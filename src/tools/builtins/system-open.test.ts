import { test, expect, describe } from "bun:test";
import { openArgv, expandHome, describeOpen, systemOpen } from "./system-open";
import type { ToolContext } from "../types";

describe("tools/system-open", () => {
  test("expandHome expands a leading ~ but leaves other paths alone", () => {
    expect(expandHome("~/Desktop").endsWith("/Desktop")).toBe(true);
    expect(expandHome("~/Desktop").startsWith("/")).toBe(true);
    expect(expandHome("/abs/path")).toBe("/abs/path");
    expect(expandHome("relative")).toBe("relative");
  });

  test("openArgv carries the target and (when given) the app", () => {
    const withTarget = openArgv("/Users/g/Desktop", undefined);
    expect(withTarget).toContain("/Users/g/Desktop");
    expect(["open", "xdg-open", "cmd"]).toContain(withTarget[0] ?? "");

    const withApp = openArgv("https://example.com", "Safari");
    expect(withApp).toContain("Safari");
    expect(withApp).toContain("https://example.com");
  });

  test("describeOpen reads naturally for each shape", () => {
    expect(describeOpen("~/Desktop", undefined)).toBe("~/Desktop");
    expect(describeOpen(undefined, "Safari")).toBe("Safari");
    expect(describeOpen("file.pdf", "Preview")).toBe("file.pdf in Preview");
  });

  test("the tool is caution, so it is gated by consent", () => {
    expect(systemOpen.name).toBe("open_item");
    expect(systemOpen.risk).toBe("caution");
  });

  test("opening with neither a target nor an app fails clearly (no spawn)", async () => {
    const ctx = { root: "/tmp", sessionId: "t" } as unknown as ToolContext;
    const res = await systemOpen.invoke({}, ctx);
    expect(res.ok).toBe(false);
    expect(res.content).toContain("Nothing to open");
  });
});
