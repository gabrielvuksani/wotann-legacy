import { readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";

import { defineTool } from "../define";
import { confinePath } from "../guards/path-confinement";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".agent"]);
const MAX_FILES_VISITED = 5000;

/**
 * List files in the workspace with their byte sizes, largest first. Read-only.
 * This is what answers "which is the biggest/largest file" in one call, instead
 * of the model reading every file to compare.
 */
export const filesList = defineTool({
  name: "files_list",
  description:
    "List files in the workspace with their byte sizes, largest first. Read-only. " +
    "Use this to find the largest/biggest files or get an overview of the workspace.",
  risk: "safe",
  // A pure read of workspace state: order-independent with the other files reads, so the
  // driver may overlap a consecutive run of them.
  parallelizable: true,
  schema: z.object({
    subdir: z.string().optional(),
    limit: z.number().int().positive().max(200).optional(),
  }),
  async run(args, ctx) {
    const base = confinePath(ctx.root, ".");
    const start = args.subdir !== undefined ? confinePath(ctx.root, args.subdir) : base;
    const limit = args.limit ?? 50;
    const files: { path: string; bytes: number }[] = [];
    let visited = 0;

    async function walk(dir: string): Promise<void> {
      if (visited >= MAX_FILES_VISITED) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (visited >= MAX_FILES_VISITED) return;
        const abs = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
          await walk(abs);
          continue;
        }
        if (!entry.isFile()) continue;
        visited += 1;
        try {
          const info = await stat(abs);
          files.push({ path: relative(base, abs), bytes: info.size });
        } catch {
          // unreadable - skip
        }
      }
    }

    await walk(start);
    files.sort((a, b) => b.bytes - a.bytes);
    const top = files.slice(0, limit);
    const content =
      top.length > 0
        ? top.map((f) => `${f.bytes}\t${f.path}`).join("\n")
        : "No files found.";
    return { ok: true, content, data: { files: top, totalFound: files.length } };
  },
});
