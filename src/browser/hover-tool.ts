import { z } from "zod";

import { defineTool } from "../tools/define";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browserTrustData, emitStage, formatPage } from "./tool-format";

export const browseHover = defineTool({
  name: "browse_hover",
  description:
    "Move the pointer over an element on the current page, identified by accessibility role and name " +
    "from the latest outline. Use it to reveal hover-only menus, tooltips, previews, and controls before " +
    "reading or clicking again. Requires confirmation. Pass pageState exactly from the latest browser " +
    "read/extract output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({ role: z.string().min(1), name: z.string().min(1), pageState: pageStateField }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const view = await ctx.browser.hover({ role: args.role, name: args.name });
    emitStage(ctx, view, {
      verb: "hover",
      intent: `Hovering "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Hovered over ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, role: args.role, name: args.name, ...browserTrustData(view) },
    };
  },
});
