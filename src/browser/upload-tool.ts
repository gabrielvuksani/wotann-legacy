import { statSync } from "node:fs";
import { relative } from "node:path";
import { z } from "zod";

import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browserTrustData, emitStage, formatPage } from "./tool-format";
import { defineTool } from "../tools/define";
import { confinePath } from "../tools/guards/path-confinement";
import { blockedNavigationResult, isBlockedNavigation } from "./blocked-navigation";

const MAX_UPLOAD_FILES = 6;

export function resolveUploadFiles(root: string, paths: readonly string[]): { readonly ok: true; readonly absolute: readonly string[]; readonly display: readonly string[] } | { readonly ok: false; readonly content: string } {
  const absolute: string[] = [];
  const display: string[] = [];
  for (const path of paths) {
    let abs: string;
    try {
      abs = confinePath(root, path);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, content: `I did not upload "${path}" because ${msg}.` };
    }
    let stat;
    try {
      stat = statSync(abs);
    } catch {
      return { ok: false, content: `I could not find "${path}" in the working folder.` };
    }
    if (!stat.isFile()) return { ok: false, content: `I did not upload "${path}" because it is not a file.` };
    absolute.push(abs);
    display.push(relative(root, abs) || path);
  }
  return { ok: true, absolute, display };
}

export const browseUploadFile = defineTool({
  name: "browse_upload_file",
  description:
    "Attach one or more files from the working folder to a file input on the current web page, identified " +
    "by accessibility role and name from the latest browser outline. Files are path-confined to the " +
    "working folder. Requires confirmation and a fresh pageState; read again if the page changed.",
  risk: "caution",
  schema: z.object({
    role: z.string().min(1),
    name: z.string().min(1),
    paths: z.array(z.string().min(1)).min(1).max(MAX_UPLOAD_FILES),
    pageState: pageStateField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const files = resolveUploadFiles(ctx.root, args.paths);
    if (!files.ok) return { ok: false, content: files.content };

    const view = await ctx.browser.upload({ role: args.role, name: args.name }, files.absolute);
    if (isBlockedNavigation(view)) return blockedNavigationResult(`Attached ${files.display.length} ${files.display.length === 1 ? "file" : "files"} to ${args.role} "${args.name}"`);
    const fileWord = files.display.length === 1 ? "file" : "files";
    emitStage(ctx, view, {
      verb: "upload",
      intent: `Uploading ${files.display.length} ${fileWord} to "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Attached ${files.display.length} ${fileWord} to ${args.role} "${args.name}": ${files.display.join(", ")}. Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, role: args.role, name: args.name, paths: [...files.display], ...browserTrustData(view) },
    };
  },
});
