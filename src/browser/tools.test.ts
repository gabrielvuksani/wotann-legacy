import { test, expect, describe } from "bun:test";

import { browseRead, browserTools } from "./tools";
import type { BrowserSession } from "./session";

const fakeBrowser: BrowserSession = {
  async read(url) {
    return { url, title: "Fake Page", snapshot: '- RootWebArea "Fake Page"\n  - link "Home"', text: "hello world" };
  },
  async close() {},
};

describe("browser/tools browse_read", () => {
  test("is safe and registered", () => {
    expect(browseRead.risk).toBe("safe");
    expect(browserTools().map((t) => t.name)).toEqual(["browse_read"]);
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
