import { z } from "zod";

import { defineTool } from "../tools/define";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browserTrustData, emitStage, formatPage } from "./tool-format";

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
    if (view.url.startsWith("chrome-error")) {
      return {
        ok: false,
        content:
          `Selected "${args.option}", but the page then tried to navigate to a site that is not on the ` +
          `allowed-sites list, so the navigation was blocked. Use browse_read on an allowed site to continue.`,
      };
    }
    emitStage(ctx, view, {
      verb: "select",
      intent: `Selecting "${args.option}" in "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Selected "${args.option}" in ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, role: args.role, name: args.name, option: args.option, ...browserTrustData(view) },
    };
  },
});
