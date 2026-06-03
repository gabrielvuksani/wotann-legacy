import { z } from "zod";

import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import { isAllowed, webHost, normalizeUrl } from "./allowlist";

const MAX_TEXT = 8000;

/**
 * `browse_read` — the first browser verb: open a page in the agent's own browser and
 * read it. `safe` (read-only: no clicks, no typing). The site must be on the allowlist,
 * which is enforced here in deterministic code *before* navigation — so a prompt-injected
 * model can't reach an off-allowlist site. Click/type land later as `caution` verbs on
 * the existing consent gate.
 */
export const browseRead = defineTool({
  name: "browse_read",
  description:
    "Open a web page in your browser and read it. Returns the page title, an accessibility " +
    "outline of its headings, links, buttons, and fields, and its visible text. Read-only — it " +
    "does not click or type. The page's site must be on the allowed-sites list.",
  risk: "safe",
  schema: z.object({ url: z.string().min(1) }),
  async run(args, ctx) {
    const browser = ctx.browser;
    if (browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const url = normalizeUrl(args.url);
    if (!isAllowed(url, ctx.allowlist ?? [])) {
      const host = webHost(url) ?? url;
      return {
        ok: false,
        content: `Blocked: ${host} is not on the allowed-sites list. Ask the user to allow it (AGENT_BROWSER_ALLOWLIST).`,
      };
    }
    const view = await browser.read(url);
    const text = view.text.length > MAX_TEXT ? `${view.text.slice(0, MAX_TEXT)}\n…[truncated]` : view.text;
    return {
      ok: true,
      content:
        `# ${view.title || view.url}\n\n` +
        `## Page outline\n${view.snapshot || "(no accessible elements)"}\n\n` +
        `## Visible text\n${text}`,
      data: { url: view.url, title: view.title },
    };
  },
});

/** The browser toolset, added to the registry when a browser is wired. */
export function browserTools(): readonly RegisteredTool[] {
  return [browseRead];
}
