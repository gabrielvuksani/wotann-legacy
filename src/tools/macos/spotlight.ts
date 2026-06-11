import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";
import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineTool } from "../define";
import type { ToolContext, ToolResult } from "../types";

type SpotlightScope = "home" | "workspace";

interface SpotlightRunOptions {
  readonly timeoutMs: number;
  readonly maxBytes: number;
}

export interface SpotlightRunResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr?: string;
  readonly timedOut?: boolean;
  readonly truncated?: boolean;
}

export type SpotlightRunner = (
  argv: readonly string[],
  options: SpotlightRunOptions,
) => Promise<SpotlightRunResult>;

const DEFAULT_LIMIT = 10;
const MAX_OUTPUT_BYTES = 256_000;
const TIMEOUT_MS = 5_000;

export function spotlightArgv(scopeDir: string, query: string): readonly string[] {
  return ["/usr/bin/mdfind", "-onlyin", scopeDir, query];
}

function scopeDirectory(scope: SpotlightScope, ctx: ToolContext): string {
  return scope === "workspace" ? ctx.root : homedir();
}

function scopeLabel(scope: SpotlightScope): string {
  return scope === "workspace" ? "the working folder" : "your Home folder";
}

export function parseSpotlightPaths(stdout: string, limit: number): readonly string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const path = raw.trim();
    if (path.length === 0 || seen.has(path)) continue;
    seen.add(path);
    paths.push(path);
    if (paths.length >= limit) break;
  }
  return paths;
}

function suggestedActions(path: string): readonly Json[] {
  return [
    { tool: "reveal_in_finder", arguments: { path } },
    { tool: "open_item", arguments: { target: path }, requiresConfirmation: true },
  ];
}

function statResult(path: string): Json {
  try {
    const stat = statSync(path);
    const kind = stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other";
    return {
      path,
      name: basename(path),
      parent: dirname(path),
      kind,
      ...(stat.isFile() ? { bytes: stat.size } : {}),
      modifiedAt: stat.mtime.toISOString(),
      suggestedActions: suggestedActions(path),
    };
  } catch {
    return {
      path,
      name: basename(path),
      parent: dirname(path),
      kind: "unknown",
      suggestedActions: suggestedActions(path),
    };
  }
}

function formatSpotlightResults(query: string, scope: SpotlightScope, paths: readonly string[], truncated: boolean): string {
  if (paths.length === 0) return `No Spotlight results for "${query}" in ${scopeLabel(scope)}.`;
  const lines = [`Spotlight found ${paths.length} result${paths.length === 1 ? "" : "s"} for "${query}" in ${scopeLabel(scope)}:`];
  for (const [index, path] of paths.entries()) {
    lines.push(`${index + 1}. ${basename(path)} - ${dirname(path)}`);
  }
  lines.push("Each result includes exact reveal_in_finder and confirmation-gated open_item arguments.");
  if (truncated) lines.push("Results were truncated; refine the search to narrow it down.");
  return lines.join("\n");
}

async function readLimitedText(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit: () => void,
): Promise<{ readonly text: string; readonly truncated: boolean }> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        truncated = true;
        onLimit();
        await reader.cancel();
        break;
      }
      if (value.byteLength > remaining) {
        chunks.push(value.slice(0, remaining));
        total += remaining;
        truncated = true;
        onLimit();
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    truncated = true;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(out), truncated };
}

export async function runSpotlight(argv: readonly string[], options: SpotlightRunOptions): Promise<SpotlightRunResult> {
  let killedForLimit = false;
  try {
    const proc = Bun.spawn([...argv], { stdout: "pipe", stderr: "pipe" });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, options.timeoutMs);
    const stdout = readLimitedText(proc.stdout, options.maxBytes, () => {
      killedForLimit = true;
      proc.kill();
    });
    const stderr = readLimitedText(proc.stderr, 16_384, () => {});
    const code = await proc.exited;
    clearTimeout(timer);
    const [out, err] = await Promise.all([stdout, stderr]);
    if (timedOut) return { ok: false, stdout: out.text, stderr: "timed out", timedOut: true, truncated: out.truncated };
    if (code !== 0 && !killedForLimit) return { ok: false, stdout: out.text, stderr: err.text || `exit code ${code}`, truncated: out.truncated };
    return { ok: true, stdout: out.text, stderr: err.text, truncated: out.truncated || killedForLimit };
  } catch (err) {
    return { ok: false, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  }
}

const spotlightSearchSchema = z.object({
  query: z.string().trim().min(1).max(200),
  scope: z.enum(["home", "workspace"]).optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

type SpotlightSearchInput = z.infer<typeof spotlightSearchSchema>;

export async function spotlightSearchWithRunner(
  args: SpotlightSearchInput,
  ctx: ToolContext,
  runner: SpotlightRunner = runSpotlight,
): Promise<ToolResult> {
  const scope = args.scope ?? "home";
  const limit = args.limit ?? DEFAULT_LIMIT;
  const argv = spotlightArgv(scopeDirectory(scope, ctx), args.query);
  const result = await runner(argv, { timeoutMs: TIMEOUT_MS, maxBytes: MAX_OUTPUT_BYTES });
  if (!result.ok) {
    const reason = result.timedOut === true ? `timed out after ${TIMEOUT_MS}ms` : result.stderr ?? "unknown error";
    return { ok: false, content: `Could not search Spotlight: ${reason}` };
  }
  const paths = parseSpotlightPaths(result.stdout, limit);
  return {
    ok: true,
    content: formatSpotlightResults(args.query, scope, paths, result.truncated === true),
    data: {
      query: args.query,
      scope,
      resultCount: paths.length,
      truncated: result.truncated === true,
      results: paths.map(statResult),
    },
  };
}

export const spotlightSearch = defineTool({
  name: "spotlight_search",
  description:
    "Search macOS Spotlight for files by name or metadata in the user's Home folder, or in the " +
    "working folder when `scope` is workspace. Returns bounded file paths and metadata only; it does " +
    "not open or read file contents. Results include exact reveal_in_finder and confirmation-gated " +
    "open_item follow-up arguments. Asks first because file names can be private.",
  risk: "caution",
  schema: spotlightSearchSchema,
  async run(args, ctx) {
    return spotlightSearchWithRunner(args, ctx);
  },
});
