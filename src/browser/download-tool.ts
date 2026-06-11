import { constants } from "node:fs";
import { access, copyFile, mkdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative } from "node:path";
import { z } from "zod";

import { defineTool } from "../tools/define";
import { confinePath } from "../tools/guards/path-confinement";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browserTrustData, emitStage, formatPage } from "./tool-format";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function cleanFileName(name: string): string {
  const clean = basename(name).replace(/[^\w .@()-]+/g, "_").trim();
  return clean.length > 0 ? clean : "download";
}

async function defaultDestination(root: string, fileName: string): Promise<{ readonly abs: string; readonly display: string }> {
  const clean = cleanFileName(fileName);
  const ext = extname(clean);
  const stem = ext.length > 0 ? clean.slice(0, -ext.length) : clean;
  for (let n = 1; n <= 100; n++) {
    const name = n === 1 ? clean : `${stem}-${n}${ext}`;
    const abs = confinePath(root, join("downloads", name));
    if (!(await exists(abs))) return { abs, display: relative(root, abs) || name };
  }
  throw new Error("could not choose a free downloads path.");
}

async function requestedDestination(root: string, path: string): Promise<{ readonly abs: string; readonly display: string }> {
  const abs = confinePath(root, path);
  if (await exists(abs)) throw new Error(`"${path}" already exists; choose a new save path.`);
  return { abs, display: relative(root, abs) || path };
}

export const browseDownloadFile = defineTool({
  name: "browse_download_file",
  description:
    "Click a page control that starts a file download, wait for the browser download to finish, and save " +
    "the file into the working folder. Use path to choose a relative save location; otherwise it saves " +
    "under downloads/. Requires confirmation and a fresh pageState.",
  risk: "caution",
  schema: z.object({
    role: z.string().min(1),
    name: z.string().min(1),
    path: z.string().min(1).optional().describe("Optional relative destination inside the working folder."),
    pageState: pageStateField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    if (args.path !== undefined) {
      try {
        await requestedDestination(ctx.root, args.path);
      } catch (err) {
        return { ok: false, content: err instanceof Error ? err.message : String(err) };
      }
    }

    const downloaded = await ctx.browser.download({ role: args.role, name: args.name });
    const dest = args.path === undefined
      ? await defaultDestination(ctx.root, downloaded.fileName)
      : await requestedDestination(ctx.root, args.path);
    await mkdir(dirname(dest.abs), { recursive: true });
    try {
      await copyFile(downloaded.path, dest.abs, constants.COPYFILE_EXCL);
    } catch (err) {
      return { ok: false, content: `The file downloaded, but I could not save it to "${dest.display}": ${err instanceof Error ? err.message : String(err)}` };
    }
    const copied = await stat(dest.abs);
    const view = {
      url: downloaded.url,
      title: downloaded.title,
      state: downloaded.pageState,
      snapshot: downloaded.snapshot,
      text: downloaded.text,
    };
    emitStage(ctx, view, { verb: "download", intent: `Downloading "${downloaded.fileName}"`, target: { role: args.role, name: args.name } });
    return {
      ok: true,
      content:
        `Downloaded ${downloaded.fileName} to ${dest.display} (${copied.size} bytes). Now on ${downloaded.url}\n\n` +
        `${formatPage(view)}`,
      data: {
        url: downloaded.url,
        pageState: downloaded.pageState,
        role: args.role,
        name: args.name,
        path: dest.display,
        fileName: downloaded.fileName,
        bytes: copied.size,
        ...browserTrustData(view),
      },
    };
  },
});
