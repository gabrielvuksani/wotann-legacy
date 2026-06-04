import { test, expect, describe } from "bun:test";

import { browseRead, browseClick, browseType, browsePress, browseScroll, browseBack, browseUndo, browserTools } from "./tools";
import type { BrowserSession } from "./session";
import { isAllowed } from "./allowlist";

const fakeBrowser: BrowserSession = {
  async read(url) {
    return { url, title: "Fake Page", snapshot: '- RootWebArea "Fake Page"\n  - link "Home"', text: "hello world" };
  },
  async click(target) {
    return { url: "https://example.com/clicked", title: "Clicked", snapshot: `did ${target.role} ${target.name}`, text: "after click" };
  },
  async type(target, text) {
    return { url: "https://example.com/typed", title: "Typed", snapshot: `typed into ${target.name}`, text: `wrote ${text}` };
  },
  async press(key) {
    return { url: "https://example.com/pressed", title: "Pressed", snapshot: `pressed ${key}`, text: `after ${key}` };
  },
  async scroll(direction) {
    return { url: "https://example.com/scrolled", title: "Scrolled", snapshot: `scrolled ${direction}`, text: "more content" };
  },
  async back() {
    return { url: "https://example.com/prev", title: "Prev", snapshot: "previous page", text: "back content" };
  },
  async undo() {
    return { url: "https://example.com/before", title: "Before", snapshot: "before the action", text: "undone content" };
  },
  allows(url) {
    return isAllowed(url, ["example.com"]);
  },
  allow() {},
  async close() {},
};

describe("browser/tools", () => {
  test("registered: read/scroll/back (safe) + click/type/press (caution behind the consent gate)", () => {
    expect(browseRead.risk).toBe("safe");
    expect(browseScroll.risk).toBe("safe");
    expect(browseBack.risk).toBe("safe");
    expect(browseUndo.risk).toBe("safe");
    expect(browseClick.risk).toBe("caution");
    expect(browseType.risk).toBe("caution");
    expect(browsePress.risk).toBe("caution");
    expect(browserTools().map((t) => t.name)).toEqual([
      "browse_read",
      "browse_click",
      "browse_type",
      "browse_press",
      "browse_scroll",
      "browse_back",
      "browse_undo",
    ]);
  });

  test("browse_click calls the session and returns the resulting page", async () => {
    const res = await browseClick.invoke({ role: "button", name: "Sign in" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Clicked button "Sign in"');
    expect(res.content).toContain("after click");
  });

  test("browse_type passes the text through to the session", async () => {
    const res = await browseType.invoke({ role: "textbox", name: "Search", text: "bun" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain('Typed into textbox "Search"');
    expect(res.content).toContain("wrote bun");
  });

  test("browse_press sends the key through to the session (e.g. Enter to submit)", async () => {
    const res = await browsePress.invoke({ key: "Enter" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Pressed Enter");
    expect(res.content).toContain("after Enter");
  });

  test("browse_scroll (safe) scrolls the page; direction defaults to down", async () => {
    const down = await browseScroll.invoke({ direction: "down" }, { root: "/", browser: fakeBrowser });
    expect(down.ok).toBe(true);
    expect(down.content).toContain("Scrolled down");
    expect(down.content).toContain("more content");
    const dflt = await browseScroll.invoke({}, { root: "/", browser: fakeBrowser }); // no direction -> down
    expect(dflt.content).toContain("Scrolled down");
  });

  test("browse_back (safe) goes back to the previous page", async () => {
    const res = await browseBack.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Went back");
    expect(res.content).toContain("back content");
  });

  test("browse_undo (safe) reverts the last action", async () => {
    const res = await browseUndo.invoke({}, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Undid the last action");
    expect(res.content).toContain("undone content");
  });

  test("the action tools fail as a value when no browser is wired", async () => {
    expect((await browseClick.invoke({ role: "button", name: "x" }, { root: "/" })).ok).toBe(false);
    expect((await browseType.invoke({ role: "textbox", name: "x", text: "y" }, { root: "/" })).ok).toBe(false);
    expect((await browsePress.invoke({ key: "Enter" }, { root: "/" })).ok).toBe(false);
    expect((await browseScroll.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseBack.invoke({}, { root: "/" })).ok).toBe(false);
    expect((await browseUndo.invoke({}, { root: "/" })).ok).toBe(false);
  });

  test("an off-allowlist site stops by default when no consent is wired", async () => {
    const res = await browseRead.invoke({ url: "https://evil.test/" }, { root: "/", browser: fakeBrowser });
    expect(res.ok).toBe(false);
    expect(res.content).toContain("evil.test");
  });

  test("an off-allowlist site the user approves is opened and read", async () => {
    const asked: string[] = [];
    const res = await browseRead.invoke(
      { url: "https://wikipedia.com/" },
      {
        root: "/",
        browser: fakeBrowser,
        confirmSiteAccess: async (host) => {
          asked.push(host);
          return true;
        },
      },
    );
    expect(asked).toEqual(["wikipedia.com"]);
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Fake Page");
  });

  test("an off-allowlist site the user declines is not opened", async () => {
    const res = await browseRead.invoke(
      { url: "https://wikipedia.com/" },
      { root: "/", browser: fakeBrowser, confirmSiteAccess: async () => false },
    );
    expect(res.ok).toBe(false);
    expect(res.content).toContain("wikipedia.com");
  });

  test("reads an allowlisted page via the browser session", async () => {
    const res = await browseRead.invoke(
      { url: "https://example.com/" },
      { root: "/", browser: fakeBrowser, allowlist: ["example.com"] },
    );
    expect(res.ok).toBe(true);
    expect(res.content).toContain("Fake Page");
    expect(res.content).toContain("hello world");
    expect(res.content).toContain('link "Home"');
  });

  test("without a browser wired, fails as a value (never throws)", async () => {
    const res = await browseRead.invoke({ url: "https://example.com/" }, { root: "/", allowlist: ["example.com"] });
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("isn't available");
  });
});
