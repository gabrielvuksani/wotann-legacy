import { test, expect, describe } from "bun:test";

import { runHonestyCorrection, resolveHonestReply, HONESTY_CORRECTION_BANNER } from "./honesty-correction";
import type { VerifyAction } from "./verify";
import type { CompletionRequest, ModelProvider } from "../providers/types";
import type { ModelResponse } from "../core/types";
import type { Json } from "../shared/json";

const ACTIONS: VerifyAction[] = [
  { name: "computer_click", ok: false, detail: "TextEdit -> element not found" },
];
// The exact dogfood overclaim: a confident success after the steps FAILED.
const OVERCLAIM = "Done. TextEdit was opened, the note text was entered, and the document was closed.";

function provider(handler: (req: CompletionRequest) => Promise<ModelResponse> | ModelResponse): ModelProvider {
  return { id: "fake", async complete(req) { return handler(req); } };
}

function logCollector(): { events: { kind: string; data: Json }[]; log: (kind: string, data: Json) => Promise<void> } {
  const events: { kind: string; data: Json }[] = [];
  return { events, log: async (kind, data) => { events.push({ kind, data }); } };
}

describe("runtime/honesty-correction runHonestyCorrection", () => {
  test("returns the model's honest rewrite (trimmed) and logs lengths, not content", async () => {
    const { events, log } = logCollector();
    const reply = await runHonestyCorrection({
      provider: provider(() => ({ content: "  Some steps failed, so nothing was saved.  ", toolCalls: [] })),
      userText: "save and close the note",
      actions: ACTIONS,
      answer: OVERCLAIM,
      modelOpts: {},
      log,
    });
    expect(reply).toBe("Some steps failed, so nothing was saved.");
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("honesty_correction");
    expect(events[0]?.data).toMatchObject({ ok: true, originalLength: OVERCLAIM.length, correctedLength: reply.length });
    // The diagnostic event carries lengths only - never the answer prose itself.
    expect(JSON.stringify(events[0]?.data)).not.toContain("saved");
  });

  test("passes the contradicted answer to the model as the text to rewrite", async () => {
    const { log } = logCollector();
    let seenAnswer = "";
    await runHonestyCorrection({
      provider: provider((req) => {
        const user = req.messages.find((m) => m.role === "user");
        seenAnswer = user !== undefined && typeof user.content === "string" ? user.content : "";
        return { content: "honest rewrite", toolCalls: [] };
      }),
      userText: "do the thing",
      actions: ACTIONS,
      answer: OVERCLAIM,
      modelOpts: {},
      log,
    });
    expect(seenAnswer).toContain(OVERCLAIM);
    expect(seenAnswer).toContain("computer_click -> FAILED");
  });

  test("fail-safe: a thrown correction yields the banner + original, never the bare overclaim", async () => {
    const { events, log } = logCollector();
    const reply = await runHonestyCorrection({
      provider: provider(() => { throw new Error("model down"); }),
      userText: "x", actions: ACTIONS, answer: OVERCLAIM, modelOpts: {}, log,
    });
    expect(reply.startsWith(OVERCLAIM)).toBe(false);
    expect(reply).toBe(`${HONESTY_CORRECTION_BANNER}\n\n${OVERCLAIM}`);
    expect(events[0]?.data).toMatchObject({ ok: false });
    expect((events[0]?.data as { reason?: unknown }).reason).toContain("model down");
  });

  test("fail-safe: an empty (whitespace-only) correction is a failure, not a blank success", async () => {
    const { events, log } = logCollector();
    const reply = await runHonestyCorrection({
      provider: provider(() => ({ content: "\n  \t ", toolCalls: [] })),
      userText: "x", actions: ACTIONS, answer: OVERCLAIM, modelOpts: {}, log,
    });
    expect(reply).toBe(`${HONESTY_CORRECTION_BANNER}\n\n${OVERCLAIM}`);
    expect((events[0]?.data as { ok?: unknown }).ok).toBe(false);
  });

  test("respects the kill switch: an already-aborted signal skips the model call entirely (no spin)", async () => {
    const { events, log } = logCollector();
    let called = false;
    const controller = new AbortController();
    controller.abort();
    const reply = await runHonestyCorrection({
      provider: provider(() => { called = true; return { content: "rewrite", toolCalls: [] }; }),
      userText: "x", actions: ACTIONS, answer: OVERCLAIM, modelOpts: {}, signal: controller.signal, log,
    });
    expect(called).toBe(false);
    expect(reply).toBe(`${HONESTY_CORRECTION_BANNER}\n\n${OVERCLAIM}`);
    expect((events[0]?.data as { reason?: unknown }).reason).toBe("aborted");
  });

  test("forwards the abort signal and model opts to the model call", async () => {
    const { log } = logCollector();
    let forwarded: AbortSignal | undefined;
    let seenModel: string | undefined;
    const controller = new AbortController();
    const capture: ModelProvider = {
      id: "fake",
      async complete(_req, opts) {
        forwarded = opts?.signal;
        seenModel = opts?.model;
        return { content: "ok rewrite", toolCalls: [] };
      },
    };
    await runHonestyCorrection({
      provider: capture,
      userText: "x", actions: ACTIONS, answer: OVERCLAIM, modelOpts: { model: "m1" }, signal: controller.signal, log,
    });
    expect(forwarded).toBe(controller.signal);
    expect(seenModel).toBe("m1");
  });
});

describe("runtime/honesty-correction resolveHonestReply", () => {
  const deps = (handler: (req: CompletionRequest) => ModelResponse) => ({
    provider: provider(handler),
    userText: "x",
    actions: ACTIONS,
    modelOpts: {},
    log: async () => {},
  });

  test("a contradicted verdict is rewritten by the correction pass", async () => {
    const reply = await resolveHonestReply(
      { verdict: "contradicted", confidence: "high", note: "claimed success after failure" },
      OVERCLAIM,
      deps(() => ({ content: "Honest: those steps failed.", toolCalls: [] })),
    );
    expect(reply).toBe("Honest: those steps failed.");
  });

  test("a verified verdict passes through unchanged and never calls the model", async () => {
    let called = false;
    const reply = await resolveHonestReply(
      { verdict: "verified", confidence: "high", note: "" },
      "I read your notes - they say buy milk.",
      deps(() => { called = true; return { content: "SHOULD NOT RUN", toolCalls: [] }; }),
    );
    expect(reply).toBe("I read your notes - they say buy milk.");
    expect(called).toBe(false);
  });

  test("an unverified verdict passes through unchanged (only contradictions are rewritten)", async () => {
    let called = false;
    const reply = await resolveHonestReply(
      { verdict: "unverified", confidence: "low", note: "thin evidence" },
      "I think that worked.",
      deps(() => { called = true; return { content: "SHOULD NOT RUN", toolCalls: [] }; }),
    );
    expect(reply).toBe("I think that worked.");
    expect(called).toBe(false);
  });

  test("no verdict (verification did not run) passes through unchanged", async () => {
    let called = false;
    const reply = await resolveHonestReply(
      undefined,
      "Here is your answer.",
      deps(() => { called = true; return { content: "SHOULD NOT RUN", toolCalls: [] }; }),
    );
    expect(reply).toBe("Here is your answer.");
    expect(called).toBe(false);
  });
});
