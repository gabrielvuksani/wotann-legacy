import { z } from "zod";

import { defineTool } from "../tools/define";
import type { PageView } from "./session";
import { emitStage, formatPage } from "./tool-format";

const pageStateField = z
  .string()
  .min(1)
  .describe("Exact Page state token from the latest browse_read/browse_get_text/browse_wait_for/browse_extract output.");

async function requireFreshPageState(ctx: { browser?: { currentPage(): Promise<PageView> } }, pageState: string) {
  if (ctx.browser === undefined) return { ok: false as const, content: "The browser isn't available right now." };
  const current = await ctx.browser.currentPage();
  if (current.state !== pageState) {
    return {
      ok: false as const,
      content:
        `The page changed after it was read, so I did not act on the stale target.\n\n` +
        `Expected page state: ${pageState}\nCurrent page state: ${current.state}\n\n` +
        `${formatPage(current)}`,
      data: { url: current.url, title: current.title, pageState: current.state },
    };
  }
  return { ok: true as const, view: current };
}

export const browseSelect = defineTool({
  name: "browse_select",
  description:
    "Select an option in a native dropdown/select control on the page the browser currently has open, " +
    "identified by accessibility role and name from the latest outline (usually role 'combobox'). Use " +
    "browse_extract with kind 'fields' first to see select options when needed. For custom dropdowns, " +
    "use browse_click and browse_wait_for instead. Requires confirmation. Pass pageState exactly from " +
    "the latest browser read/extract output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({
    role: z.string().min(1),
    name: z.string().min(1),
    option: z.string().min(1).describe("The visible option label or exact option value to choose."),
    pageState: pageStateField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const view = await ctx.browser.select({ role: args.role, name: args.name }, args.option);
    emitStage(ctx, view, {
      verb: "select",
      intent: `Selecting "${args.option}" in "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Selected "${args.option}" in ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, role: args.role, name: args.name, option: args.option },
    };
  },
});
