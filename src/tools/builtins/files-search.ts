import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";

import { defineTool } from "../define";
import { confinePath } from "../guards/path-confinement";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".agent"]);
const MAX_FILES_VISITED = 5000;
const MAX_CONTENT_BYTES = 256 * 1024;

/**
 * The "find" half of the v0 verb: locate files in the workspace whose relative
 * path or text content contains a query. Read-only and bounded (skips heavy
 * dirs, caps files visited and bytes read), so it is always `safe`.
 */
export const filesSearch = defineTool({
  name: "files_search",
  description:
    "Find files in the workspace whose path or text content contains the query " +
    "(case-insensitive). Read-only. Returns matching relative paths.",
  risk: "safe",
  // A pure read of workspace state: order-independent with the other files reads, so the
  // driver may overlap a consecutive run of them.
  parallelizable: true,
  schema: z.object({
    query: z.string().min(1),
    limit: z.number().int().positive().max(50).optional(),
  }),
  async run(args, ctx) {
    const root = confinePath(ctx.root, ".");
    const needle = args.query.toLowerCase();
    const limit = args.limit ?? 20;
    const matches: { path: string; reason: "name" | "content" }[] = [];
    let visited = 0;

    async function walk(dir: string): Promise<void> {
      if (matches.length >= limit || visited >= MAX_FILES_VISITED) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return; // unreadable directory - skip
      }
      for (const entry of entries) {
        if (matches.length >= limit || visited >= MAX_FILES_VISITED) return;
        const abs = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
          await walk(abs);
          continue;
        }
        if (!entry.isFile()) continue;
        visited++;
        const rel = relative(root, abs);
        if (rel.toLowerCase().includes(needle)) {
          matches.push({ path: rel, reason: "name" });
          continue;
        }
        try {
          const info = await stat(abs);
          if (info.size > MAX_CONTENT_BYTES) continue;
          const text = await readFile(abs, "utf8");
          if (text.toLowerCase().includes(needle)) {
            matches.push({ path: rel, reason: "content" });
          }
        } catch {
          // binary or unreadable - not a text match
        }
      }
    }

    await walk(root);
    const content =
      matches.length > 0
        ? matches.map((m) => `${m.path} (${m.reason} match)`).join("\n")
        : `No files matching ${JSON.stringify(args.query)}.`;
    return { ok: true, content, data: { matches } };
  },
});
