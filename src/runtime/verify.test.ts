import { test, expect, describe } from "bun:test";

import { parseVerdict, formatActionsForVerify, buildVerifyMessages, buildHonestyCorrectionMessages, clip, fitEvidenceToBudget, shouldRerunVerification, rateEvidence } from "./verify";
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

  test("the labeled VERDICT wins over loose words in the NOTE", () => {
    expect(parseVerdict("VERDICT: verified | CONFIDENCE: high | NOTE: nothing was contradicted").verdict).toBe("verified");
    expect(parseVerdict("VERDICT: contradicted | CONFIDENCE: high | NOTE: the claim is not verified by results").verdict).toBe("contradicted");
  });

  test("a loose reply without the labeled field still parses by word", () => {
    expect(parseVerdict("The answer is contradicted by the failed command.").verdict).toBe("contradicted");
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

describe("runtime/verify rateEvidence", () => {
  test("grades high-confidence verified action evidence as strong", () => {
    expect(rateEvidence(
      { verdict: "verified", confidence: "high", note: "" },
      [{ name: "files_read", ok: true, detail: "notes.md -> done" }],
    )).toMatchObject({ grade: "strong", successfulActions: 1, failedActions: 0 });
  });

  test("grades lower-confidence support as partial", () => {
    expect(rateEvidence(
      { verdict: "verified", confidence: "medium", note: "" },
      [{ name: "browse_read", ok: true, detail: "page" }],
    ).grade).toBe("partial");
  });

  test("downgrades verified evidence with mixed action outcomes", () => {
    expect(rateEvidence(
      { verdict: "verified", confidence: "high", note: "" },
      [
        { name: "browse_read", ok: true, detail: "page" },
        { name: "files_write", ok: false, detail: "permission denied" },
      ],
    )).toMatchObject({ grade: "partial", label: "Mixed evidence", successfulActions: 1, failedActions: 1 });
  });

  test("grades unverified or no-success evidence as thin", () => {
    expect(rateEvidence(
      { verdict: "unverified", confidence: "low", note: "" },
      [{ name: "files_search", ok: true, detail: "matches" }],
    ).grade).toBe("thin");
    expect(rateEvidence(
      { verdict: "verified", confidence: "high", note: "" },
      [{ name: "files_read", ok: false, detail: "missing" }],
    )).toMatchObject({ grade: "thin", successfulActions: 0, failedActions: 1 });
  });

  test("grades contradictions as conflicts even when actions succeeded", () => {
    expect(rateEvidence(
      { verdict: "contradicted", confidence: "high", note: "" },
      [{ name: "browse_read", ok: true, detail: "page" }],
    ).grade).toBe("conflict");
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

describe("runtime/verify fitEvidenceToBudget", () => {
  test("returns actions unchanged when the total fits the budget", () => {
    const actions: VerifyAction[] = [
      { name: "files_read", ok: true, detail: "a".repeat(100) },
      { name: "browse_read", ok: true, detail: "b".repeat(100) },
    ];
    expect(fitEvidenceToBudget(actions, 1_000)).toEqual(actions);
  });

  test("floors the OLDEST actions first; the newest keeps its full detail", () => {
    const actions: VerifyAction[] = [
      { name: "old_read", ok: true, detail: "O".repeat(10_000) },
      { name: "new_read", ok: true, detail: "N".repeat(10_000) },
    ];
    const fitted = fitEvidenceToBudget(actions, 12_000);
    expect(fitted[1]?.detail).toBe("N".repeat(10_000));
    expect(fitted[0]?.detail.length).toBeLessThan(10_000);
    expect(fitted[0]?.detail).toContain("chars omitted");
    // Order, names, and outcomes survive - only the detail shrinks.
    expect(fitted.map((a) => a.name)).toEqual(["old_read", "new_read"]);
    expect(fitted.every((a) => a.ok)).toBe(true);
  });

  test("never drops an action entirely, even when the budget is exhausted", () => {
    const actions: VerifyAction[] = [
      { name: "first", ok: false, detail: "F".repeat(20_000) },
      { name: "second", ok: true, detail: "S".repeat(20_000) },
      { name: "third", ok: true, detail: "T".repeat(20_000) },
    ];
    const fitted = fitEvidenceToBudget(actions, 20_000);
    expect(fitted).toHaveLength(3);
    expect(fitted[2]?.detail).toBe("T".repeat(20_000));
    expect(fitted[0]?.detail.length).toBeGreaterThan(0);
    expect(fitted[1]?.detail.length).toBeGreaterThan(0);
  });

  test("handles an empty action list", () => {
    expect(fitEvidenceToBudget([], 1_000)).toEqual([]);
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

  test("bounds total evidence: a long-stale action shrinks while the newest stays whole", () => {
    const actions: VerifyAction[] = Array.from({ length: 12 }, (_, i) => ({
      name: `read_${i}`,
      ok: true,
      detail: `HEAD-${i} ` + "x".repeat(9_000) + ` TAIL-${i}`,
    }));
    const msgs = buildVerifyMessages("read everything", actions, "All read.");
    const user = msgs[1]?.role === "user" ? msgs[1].content : "";
    // Every action is still present by name and outcome...
    for (let i = 0; i < 12; i += 1) expect(user).toContain(`read_${i} -> ok`);
    // ...and the newest action's detail survives in full while the total stays bounded.
    expect(user).toContain("TAIL-11");
    expect(user.length).toBeLessThan(100_000);
  });
});

describe("runtime/verify buildHonestyCorrectionMessages", () => {
  test("carries the request, the FAILED actions, the overclaim, and the honesty instruction", () => {
    const actions: VerifyAction[] = [
      { name: "computer_click", ok: false, detail: "TextEdit -> element not found" },
      { name: "computer_type", ok: false, detail: "the note -> no focused field" },
    ];
    const msgs = buildHonestyCorrectionMessages(
      "open TextEdit, type the note, and close it",
      actions,
      "Done. TextEdit was opened, the note text was entered, and the document was closed.",
    );
    expect(msgs).toHaveLength(2);
    expect(msgs[0]?.role).toBe("system");
    expect(msgs[1]?.role).toBe("user");
    const system = msgs[0]?.role === "system" ? msgs[0].content : "";
    const user = msgs[1]?.role === "user" ? msgs[1].content : "";
    // The instruction demands honesty and bans success words for failed steps.
    expect(system).toContain("strictly honest");
    expect(system.toLowerCase()).toContain("do not use");
    expect(system).toContain("FAILED");
    // The evidence shows BOTH failures, and the original answer is present to be rewritten.
    expect(user).toContain("open TextEdit, type the note, and close it");
    expect(user).toContain("computer_click -> FAILED");
    expect(user).toContain("computer_type -> FAILED");
    expect(user).toContain("Done. TextEdit was opened");
  });

  test("reuses the verifier's evidence budget: the newest action survives whole, none are dropped", () => {
    const actions: VerifyAction[] = Array.from({ length: 12 }, (_, i) => ({
      name: `step_${i}`,
      ok: i % 2 === 0,
      detail: `HEAD-${i} ` + "x".repeat(9_000) + ` TAIL-${i}`,
    }));
    const msgs = buildHonestyCorrectionMessages("do it all", actions, "All done.");
    const user = msgs[1]?.role === "user" ? msgs[1].content : "";
    for (let i = 0; i < 12; i += 1) expect(user).toContain(`step_${i} ->`);
    expect(user).toContain("TAIL-11");
    expect(user.length).toBeLessThan(100_000);
  });
});
