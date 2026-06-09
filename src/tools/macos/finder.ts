import { statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineTool } from "../define";
import type { ToolContext, ToolResult } from "../types";
import { runOsascript, type OsascriptResult } from "./osascript";

type FinderRunner = (script: string, args: readonly string[]) => Promise<OsascriptResult>;

const DEFAULT_LIMIT = 20;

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
    };
  } catch {
    return {
      path,
      name: basename(path),
      parent: dirname(path),
      kind: "unknown",
    };
  }
}

function formatFinderSelection(paths: readonly string[], truncated: boolean): string {
  if (paths.length === 0) return "Finder has no selected files or folders.";
  const lines = [`Finder has ${paths.length} selected item${paths.length === 1 ? "" : "s"}:`];
  for (const [index, path] of paths.entries()) {
    lines.push(`${index + 1}. ${basename(path)} - ${dirname(path)}`);
  }
  if (truncated) lines.push("Selection was truncated; use fewer selected items for a complete list.");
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
    "it does not open or read file contents. Asks first because filenames and folder names can be private.",
  risk: "caution",
  schema: finderSelectionSchema,
  async run(args, ctx) {
    return finderSelectionWithRunner(args, ctx);
  },
});
