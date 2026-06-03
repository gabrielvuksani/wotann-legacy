import { test, expect, describe } from "bun:test";

import { isAllowed, webHost } from "./allowlist";

const LIST = ["example.com", "wikipedia.org"];

describe("browser/allowlist", () => {
  test("allows an exact allowlisted host", () => {
    expect(isAllowed("https://example.com/page", LIST)).toBe(true);
  });

  test("allows a subdomain of an allowlisted host", () => {
    expect(isAllowed("https://en.wikipedia.org/wiki/Bun", LIST)).toBe(true);
  });

  test("denies a host not on the list (default-deny)", () => {
    expect(isAllowed("https://evil.test/", LIST)).toBe(false);
    expect(isAllowed("https://example.com/", [])).toBe(false); // empty list allows nothing
  });

  test("does not let a lookalike host slip through", () => {
    expect(isAllowed("https://evilexample.com/", LIST)).toBe(false);
    expect(isAllowed("https://example.com.evil.test/", LIST)).toBe(false);
  });

  test("refuses non-web schemes outright (file:, data:, etc.)", () => {
    expect(isAllowed("file:///etc/passwd", LIST)).toBe(false);
    expect(isAllowed("data:text/html,<h1>x</h1>", LIST)).toBe(false);
    expect(isAllowed("javascript:alert(1)", LIST)).toBe(false);
  });

  test("refuses a malformed URL", () => {
    expect(isAllowed("not a url", LIST)).toBe(false);
    expect(webHost("not a url")).toBe(null);
  });

  test("webHost lowercases and extracts the host", () => {
    expect(webHost("https://EN.Wikipedia.ORG/x")).toBe("en.wikipedia.org");
  });
});
