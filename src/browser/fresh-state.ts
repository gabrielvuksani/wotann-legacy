import { z } from "zod";

import type { PageView } from "./session";
import { formatPage } from "./tool-format";

export const pageStateField = z
  .string()
  .min(1)
  .describe("Exact Page state token from the latest browse_read/browse_get_text/browse_find_text/browse_wait_for/browse_extract output.");

export async function requireFreshPageState(ctx: { browser?: { currentPage(): Promise<PageView> } }, pageState: string) {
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
