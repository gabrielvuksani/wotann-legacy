import { describe, expect, test } from "bun:test";

import type { BrowserSession } from "./session";
import { browseExecute } from "./tools";

const currentPage = {
  url: "https://example.com/current",
  title: "Current",
  state: "page-current",
  snapshot: '- RootWebArea "Current"',
  text: "top content",
};

function makeBrowser(): { readonly browser: BrowserSession; readonly undoCalls: () => number } {
  let undoCount = 0;
  const browser = {
    async currentPage() { return currentPage; },
    async scroll(direction) {
      return {
        url: "https://example.com/current",
        title: "Current",
        state: `page-scrolled-${direction}`,
        snapshot: '- RootWebArea "Current"',
        text: `more content after scrolling ${direction}`,
      };
    },
    async undo() {
      undoCount += 1;
      return currentPage;
    },
  } as BrowserSession;
  return { browser, undoCalls: () => undoCount };
}

describe("browse_execute scroll step", () => {
  test("reveals content without adding an undo action", async () => {
    const { browser, undoCalls } = makeBrowser();
    const res = await browseExecute.invoke(
      {
        intent: "Reveal the next page section",
        pageState: currentPage.state,
        steps: [{ action: "scroll", direction: "down" }],
        expect: { text: "more content" },
      },
      { root: "/", browser },
    );

    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      verified: true,
      pageState: "page-scrolled-down",
      completedActions: 0,
      steps: [{ index: 0, action: "scroll", intent: "Scrolling down", ok: true }],
    });
    expect(undoCalls()).toBe(0);
  });
});
