import { test, expect, describe } from "bun:test";

import { browseRead, browseClick, browseType, browsePress, browserTools } from "./tools";
import type { BrowserSession } from "./session";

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
  async close() {},
};

describe("browser/tools", () => {
  test("registered: read (safe) + click/type/press (caution behind the consent gate)", () => {
    expect(browseRead.risk).toBe("safe");
    expect(browseClick.risk).toBe("caution");
    expect(browseType.risk).toBe("caution");
    expect(browsePress.risk).toBe("caution");
    expect(browserTools().map((t) => t.name)).toEqual(["browse_read", "browse_click", "browse_type", "browse_press"]);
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

  test("the action tools fail as a value when no browser is wired", async () => {
    expect((await browseClick.invoke({ role: "button", name: "x" }, { root: "/" })).ok).toBe(false);
    expect((await browseType.invoke({ role: "textbox", name: "x", text: "y" }, { root: "/" })).ok).toBe(false);
    expect((await browsePress.invoke({ key: "Enter" }, { root: "/" })).ok).toBe(false);
  });

  test("blocks a URL whose site is not on the allowlist (default-deny, before navigating)", async () => {
    const res = await browseRead.invoke(
      { url: "https://evil.test/" },
      { root: "/", browser: fakeBrowser, allowlist: ["example.com"] },
    );
    expect(res.ok).toBe(false);
    expect(res.content.toLowerCase()).toContain("not on the allowed");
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
