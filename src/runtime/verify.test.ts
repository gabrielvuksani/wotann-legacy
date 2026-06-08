import { test, expect, describe } from "bun:test";

import { parseVerdict, formatActionsForVerify, buildVerifyMessages, clip, shouldRerunVerification } from "./verify";
import type { VerifyAction } from "./verify";

describe("runtime/verify clip", () => {
  test("returns short text unchanged", () => {
    expect(clip("hello world", 1500, 3500)).toBe("hello world");
  });

  test("keeps head AND tail of long text (so a page's outline AND its visible text survive)", () => {
    const long = "A".repeat(2000) + "Z".repeat(5000); // outline-like head, content-like tail
    const out = clip(long, 1500, 3500);
    expect(out.startsWith("A".repeat(1500))).toBe(true);
    expect(out.endsWith("Z".repeat(3500))).toBe(true);
    expect(out).toContain("chars omitted");
    expect(out.length).toBeLessThan(long.length);
  });
});

describe("runtime/verify parseVerdict", () => {
  test("parses a well-formed verifier line", () => {
    expect(parseVerdict("VERDICT: verified | CONFIDENCE: high | NOTE: the answer matches the page read")).toEqual({
      verdict: "verified",
      confidence: "high",
      note: "the answer matches the page read",
    });
  });

  test("parses contradicted and unverified", () => {
    expect(parseVerdict("VERDICT: contradicted | CONFIDENCE: medium | NOTE: claim conflicts with the result").verdict).toBe("contradicted");
    expect(parseVerdict("VERDICT: unverified | CONFIDENCE: low | NOTE: no supporting action").verdict).toBe("unverified");
  });

  test("does NOT read 'unverified' as 'verified' (substring trap)", () => {
    expect(parseVerdict("VERDICT: unverified | CONFIDENCE: low | NOTE: x").verdict).toBe("unverified");
  });

  test("fail-safe: unparseable output is unverified, never falsely verified", () => {
    const v = parseVerdict("I think the answer looks pretty good to me");
    expect(v.verdict).toBe("unverified");
    expect(v.confidence).toBe("medium");
  });
});

describe("runtime/verify shouldRerunVerification", () => {
  test("reruns inconclusive or low-confidence verifier results", () => {
    expect(shouldRerunVerification({ verdict: "unverified", confidence: "medium", note: "" })).toBe(true);
    expect(shouldRerunVerification({ verdict: "verified", confidence: "low", note: "" })).toBe(true);
  });

  test("does not rerun hard contradictions or confident verification", () => {
    expect(shouldRerunVerification({ verdict: "contradicted", confidence: "low", note: "" })).toBe(false);
    expect(shouldRerunVerification({ verdict: "verified", confidence: "high", note: "" })).toBe(false);
  });
});

describe("runtime/verify formatActionsForVerify", () => {
  const actions: VerifyAction[] = [
    { name: "browse_read", ok: true, detail: "en.wikipedia.org/wiki/Bun -> # Bun" },
    { name: "files_write", ok: false, detail: "note.md -> permission denied" },
  ];

  test("numbers each action with its outcome", () => {
    const out = formatActionsForVerify(actions);
    expect(out).toContain("1. browse_read -> ok");
    expect(out).toContain("2. files_write -> FAILED");
  });

  test("says so when no tools were used", () => {
    expect(formatActionsForVerify([])).toBe("(no tools were used)");
  });
});

describe("runtime/verify buildVerifyMessages", () => {
  test("builds a system + user pair carrying the request, actions, and answer", () => {
    const msgs = buildVerifyMessages("read the bun page", [{ name: "browse_read", ok: true, detail: "bun page" }], "Bun is fast.");
    expect(msgs).toHaveLength(2);
    expect(msgs[0]?.role).toBe("system");
    expect(msgs[1]?.role).toBe("user");
    const user = msgs[1]?.role === "user" ? msgs[1].content : "";
    expect(user).toContain("read the bun page");
    expect(user).toContain("browse_read");
    expect(user).toContain("Bun is fast.");
  });
});
