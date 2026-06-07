import { expect, test, describe } from "bun:test";
import { desktopElementMatches, requestDesktopPermission } from "./computer-use";

describe("requestDesktopPermission", () => {
  test("reports unavailable (never trusted) when the sidecar is not installed", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = "/nonexistent/wotann-cu-not-here";
    try {
      const result = await requestDesktopPermission(false);
      expect(result.available).toBe(false);
      expect(result.trusted).toBe(false);
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });
});

describe("desktopElementMatches", () => {
  test("matches AX roles without requiring the caller to include AX", () => {
    expect(desktopElementMatches({ role: "AXButton", name: "Save" }, { role: "button" })).toBe(true);
    expect(desktopElementMatches({ role: "AXTextField", name: "Search" }, { role: "button" })).toBe(false);
  });

  test("matches title and text case-insensitively against the element name", () => {
    const element = { role: "AXStaticText", name: "Export complete" };
    expect(desktopElementMatches(element, { text: "export" })).toBe(true);
    expect(desktopElementMatches(element, { title: "complete" })).toBe(true);
    expect(desktopElementMatches(element, { text: "saved" })).toBe(false);
  });
});
