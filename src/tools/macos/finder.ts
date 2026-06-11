import { statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineTool } from "../define";
import type { ToolContext, ToolResult } from "../types";
import { runOsascript, type OsascriptResult } from "./osascript";

type FinderRunner = (script: string, args: readonly string[]) => Promise<OsascriptResult>;
type FinderOpenRunner = (path: string) => Promise<{ readonly ok: boolean; readonly error?: string }>;

const DEFAULT_LIMIT = 20;
const DEFAULT_OPEN_LIMIT = 1;
const MAX_OPEN_LIMIT = 5;

export const FINDER_SELECTION_SCRIPT = `tell application "Finder"
set selectedItems to selection as alias list
set output to ""
repeat with itemRef in selectedItems
set output to output & POSIX path of itemRef & linefeed
end repeat
return output
end tell`;

export function parseFinderSelection(output: string, limit: number): readonly string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const path = raw.trim();
    if (path.length === 0 || seen.has(path)) continue;
    seen.add(path);
    paths.push(path);
    if (paths.length >= limit) break;
  }
  return paths;
}

function statSelection(path: string): Json {
  const suggestedActions: readonly Json[] = [
    { tool: "reveal_in_finder", arguments: { path } },
    { tool: "open_item", arguments: { target: path }, requiresConfirmation: true },
  ];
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
      suggestedActions,
    };
  } catch {
    return {
      path,
      name: basename(path),
      parent: dirname(path),
      kind: "unknown",
      suggestedActions,
    };
  }
}

function formatFinderSelection(paths: readonly string[], truncated: boolean): string {
  if (paths.length === 0) return "Finder has no selected files or folders.";
  const lines = [`Finder has ${paths.length} selected item${paths.length === 1 ? "" : "s"}:`];
  for (const [index, path] of paths.entries()) {
    lines.push(`${index + 1}. ${basename(path)} - ${dirname(path)}`);
  }
  lines.push("Each selected item includes exact reveal_in_finder and confirmation-gated open_item arguments.");
  if (truncated) lines.push("Selection was truncated; use fewer selected items for a complete list.");
  return lines.join("\n");
}

async function openPathWithDefaultHandler(path: string): Promise<{ readonly ok: boolean; readonly error?: string }> {
  try {
    const proc = Bun.spawn(["/usr/bin/open", path], { stdout: "pipe", stderr: "pipe" });
    const stdout = new Response(proc.stdout).text();
    const stderr = new Response(proc.stderr).text();
    const code = await proc.exited;
    const [, err] = await Promise.all([stdout, stderr]);
    if (code !== 0) return { ok: false, error: err.trim() || `open exited with code ${code}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function formatFinderOpenSelection(paths: readonly string[], selectedCount: number, truncated: boolean): string {
  if (paths.length === 0) return "Finder has no selected files or folders to open.";
  const lines = [`Opened ${paths.length} selected Finder item${paths.length === 1 ? "" : "s"}:`];
  for (const [index, path] of paths.entries()) {
    lines.push(`${index + 1}. ${basename(path)} - ${dirname(path)}`);
  }
  if (truncated) {
    const skipped = selectedCount - paths.length;
    lines.push(`${skipped} additional selected item${skipped === 1 ? "" : "s"} ${skipped === 1 ? "was" : "were"} not opened.`);
  }
  return lines.join("\n");
}

const finderSelectionSchema = z.object({
  limit: z.number().int().min(1).max(50).optional(),
});

type FinderSelectionInput = z.infer<typeof finderSelectionSchema>;

export async function finderSelectionWithRunner(
  args: FinderSelectionInput,
  _ctx: ToolContext,
  runner: FinderRunner = runOsascript,
): Promise<ToolResult> {
  const limit = args.limit ?? DEFAULT_LIMIT;
  const result = await runner(FINDER_SELECTION_SCRIPT, []);
  if (!result.ok) return { ok: false, content: `Could not read the Finder selection: ${result.error ?? "unknown error"}` };
  const allPaths = parseFinderSelection(result.output, Number.MAX_SAFE_INTEGER);
  const paths = allPaths.slice(0, limit);
  const truncated = allPaths.length > paths.length;
  return {
    ok: true,
    content: formatFinderSelection(paths, truncated),
    data: {
      resultCount: paths.length,
      truncated,
      results: paths.map(statSelection),
    },
  };
}

export const finderSelection = defineTool({
  name: "finder_selection",
  description:
    "Read the files and folders currently selected in Finder. Returns bounded paths and metadata only; " +
    "it does not open or read file contents. Results include exact reveal_in_finder and confirmation-gated " +
    "open_item follow-up arguments. Asks first because filenames and folder names can be private.",
  risk: "caution",
  schema: finderSelectionSchema,
  async run(args, ctx) {
    return finderSelectionWithRunner(args, ctx);
  },
});

const finderOpenSelectionSchema = z.object({
  limit: z.number().int().min(1).max(MAX_OPEN_LIMIT).optional(),
});

type FinderOpenSelectionInput = z.infer<typeof finderOpenSelectionSchema>;

export async function finderOpenSelectionWithRunners(
  args: FinderOpenSelectionInput,
  _ctx: ToolContext,
  selectionRunner: FinderRunner = runOsascript,
  openRunner: FinderOpenRunner = openPathWithDefaultHandler,
): Promise<ToolResult> {
  const limit = args.limit ?? DEFAULT_OPEN_LIMIT;
  const result = await selectionRunner(FINDER_SELECTION_SCRIPT, []);
  if (!result.ok) return { ok: false, content: `Could not read the Finder selection: ${result.error ?? "unknown error"}` };

  const allPaths = parseFinderSelection(result.output, Number.MAX_SAFE_INTEGER);
  const paths = allPaths.slice(0, limit);
  const opened: string[] = [];
  for (const path of paths) {
    const openedPath = await openRunner(path);
    if (!openedPath.ok) {
      return {
        ok: false,
        content:
          `Opened ${opened.length} selected Finder item${opened.length === 1 ? "" : "s"}, then could not open ${path}: ` +
          `${openedPath.error ?? "unknown error"}`,
        data: {
          selectedCount: allPaths.length,
          openedCount: opened.length,
          failedPath: path,
          opened: opened.map(statSelection),
        },
      };
    }
    opened.push(path);
  }

  const truncated = allPaths.length > opened.length;
  return {
    ok: true,
    content: formatFinderOpenSelection(opened, allPaths.length, truncated),
    data: {
      selectedCount: allPaths.length,
      openedCount: opened.length,
      truncated,
      opened: opened.map(statSelection),
    },
  };
}

export const finderOpenSelection = defineTool({
  name: "finder_open_selection",
  description:
    "Open the files, folders, or apps currently selected in Finder with their default Mac handlers. " +
    "Opens one selected item by default, or up to five with `limit`. It never reads file contents, " +
    "but it launches things on the user's Mac, so it always asks first.",
  risk: "caution",
  schema: finderOpenSelectionSchema,
  async run(args, ctx) {
    return finderOpenSelectionWithRunners(args, ctx);
  },
});
