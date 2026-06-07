import { mkdir, rename, access, stat } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { z } from "zod";

import { defineTool } from "../define";
import { confinePath } from "../guards/path-confinement";

async function pathExists(abs: string): Promise<boolean> {
  try {
    await access(abs);
    return true;
  } catch {
    return false;
  }
}

export const filesMove = defineTool({
  name: "files_move",
  description:
    "Move or rename a file inside the workspace. It refuses to overwrite an existing destination, so it " +
    "can be undone by moving the file back. Requires confirmation; say what is being moved and why.",
  risk: "caution",
  schema: z.object({
    from: z.string().min(1),
    to: z.string().min(1),
  }),
  async run(args, ctx) {
    const fromAbs = confinePath(ctx.root, args.from);
    const toAbs = confinePath(ctx.root, args.to);
    if (relative(ctx.root, fromAbs) === "" || relative(ctx.root, toAbs) === "") {
      return { ok: false, content: "Move a file or folder inside the workspace, not the workspace root itself." };
    }
    if (!(await pathExists(fromAbs))) return { ok: false, content: `${args.from} does not exist.` };
    if (await pathExists(toAbs)) return { ok: false, content: `${args.to} already exists - I will not overwrite it.` };

    const fromStat = await stat(fromAbs);
    await mkdir(dirname(toAbs), { recursive: true });
    await rename(fromAbs, toAbs);
    return {
      ok: true,
      content: `Moved ${args.from} to ${args.to}. Undo by moving ${args.to} back to ${args.from}.`,
      data: { from: args.from, to: args.to, directory: fromStat.isDirectory() },
    };
  },
});
