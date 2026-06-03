import { mkdir, writeFile, copyFile, access } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { z } from "zod";

import { defineTool } from "../define";
import { confinePath } from "../guards/path-confinement";

/** Single-level undo: the prior version is stashed here (under the gitignored .agent dir). */
const TRASH_SUBDIR = join(".agent", ".trash");

async function pathExists(abs: string): Promise<boolean> {
  try {
    await access(abs);
    return true;
  } catch {
    return false;
  }
}

/** Where a file's backup lives — mirrors the confined relative path so there are no collisions. */
function backupFor(root: string, abs: string): string {
  return join(root, TRASH_SUBDIR, relative(root, abs));
}

/**
 * The first *action* verb: write text to a workspace file (creating it, or
 * overwriting an existing one). `caution`, so the driver requires the user's
 * confirmation before it runs. Before overwriting, the previous version is backed
 * up, so the change is reversible with `files_restore` (trust by reversibility).
 */
export const filesWrite = defineTool({
  name: "files_write",
  description:
    "Write text to a file in the workspace, creating it or overwriting an existing one. Before overwriting, " +
    "the previous version is backed up so the change can be undone with files_restore. Requires the user's " +
    "confirmation, so describe what you intend before calling it.",
  risk: "caution",
  schema: z.object({
    path: z.string().min(1),
    content: z.string(),
  }),
  async run(args, ctx) {
    const abs = confinePath(ctx.root, args.path);
    const hadPrior = await pathExists(abs);
    if (hadPrior) {
      const backup = backupFor(ctx.root, abs);
      await mkdir(dirname(backup), { recursive: true });
      await copyFile(abs, backup);
    }
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, args.content, "utf8");
    const bytes = Buffer.byteLength(args.content, "utf8");
    return {
      ok: true,
      content: hadPrior
        ? `Updated ${args.path} (${bytes} bytes). The previous version was backed up — undo with files_restore.`
        : `Created ${args.path} (${bytes} bytes).`,
      data: { path: args.path, bytes, overwrote: hadPrior },
    };
  },
});

/**
 * Undo the last `files_write` to a file by restoring its backed-up previous version.
 * Also `caution` — it overwrites the file's current contents, so it confirms too.
 */
export const filesRestore = defineTool({
  name: "files_restore",
  description:
    "Undo the last files_write to a file by restoring its backed-up previous version. Requires confirmation.",
  risk: "caution",
  schema: z.object({ path: z.string().min(1) }),
  async run(args, ctx) {
    const abs = confinePath(ctx.root, args.path);
    const backup = backupFor(ctx.root, abs);
    if (!(await pathExists(backup))) {
      return { ok: false, content: `No backup found for ${args.path} — nothing to undo.` };
    }
    await mkdir(dirname(abs), { recursive: true });
    await copyFile(backup, abs);
    return { ok: true, content: `Restored the previous version of ${args.path}.`, data: { path: args.path } };
  },
});
