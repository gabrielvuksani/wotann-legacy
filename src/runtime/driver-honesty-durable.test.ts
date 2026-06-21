import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import type { ModelResponse } from "../core/types";
import type { CompletionRequest, ModelProvider } from "../providers/types";
import type { Json } from "../shared/json";
import { defaultRegistry } from "../tools";
import { readEvents } from "../sessions/store";

const OVERCLAIM = "Done. The note was saved and the document was closed.";
const HONEST = "I tried to save the note, but the write failed, so nothing was saved. Want me to retry?";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

function systemOf(request: CompletionRequest): string {
  const sys = request.messages.find((m) => m.role === "system");
  return sys !== undefined && typeof sys.content === "string" ? sys.content : "";
}

interface RoutingProvider extends ModelProvider {
  readonly calls: CompletionRequest[];
}

/** Routes the verification + correction calls by their system prompt; main turn replies stay FIFO. */
function routingProvider(main: readonly ModelResponse[], verdict: ModelResponse, correct: ModelResponse): RoutingProvider {
  const calls: CompletionRequest[] = [];
  let mainIndex = 0;
  return {
    id: "routing",
    calls,
    async complete(request: CompletionRequest, opts): Promise<ModelResponse> {
      calls.push(request);
      const system = systemOf(request);
      if (system.includes("verifier guarding against silent failure")) return verdict;
      if (system.includes("Rewrite your final answer to be strictly honest")) return correct;
      const reply = main[mainIndex] ?? { content: "", toolCalls: [] };
      mainIndex += 1;
      // Mirror real providers: the final answer streams as it is produced (the overclaim, here).
      if (reply.toolCalls.length === 0 && reply.content.length > 0) opts?.onDelta?.(reply.content);
      return reply;
    },
  };
}

describe("runtime/driver honesty correction durability", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-honest-durable-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-honest-durable-ws-"));
    await writeFile(join(ws, "notes.md"), "buy milk", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, extra?: Partial<RuntimeServices>): RuntimeServices {
    return { provider, registry: defaultRegistry(), sessionsDir: dir, workspaceRoot: ws, verify: true, ...extra };
  }

  test("a contradicted turn persists a superseding correction while keeping the original log + order", async () => {
    const provider = routingProvider(
      [call("c1", "files_search", { query: "notes" }), { content: OVERCLAIM, toolCalls: [] }],
      { content: "VERDICT: contradicted | CONFIDENCE: high | NOTE: claimed success after failure", toolCalls: [] },
      { content: HONEST, toolCalls: [] },
    );
    const events: Array<{ kind: string; data: Json }> = [];
    const deltas: string[] = [];
    const result = await runTurn(
      services(provider, { onEvent: (kind, data) => events.push({ kind, data }), onDelta: (text) => deltas.push(text) }),
      "turn1",
      "open TextEdit, save the note, and close it",
    );

    expect(result.reply).toBe(HONEST);

    const log = await readEvents(dir, "turn1");
    const kinds = log.map((e) => e.kind);
    // Durability: the ORIGINAL assistant_message is still logged (no reorder, no regression if the
    // process dies during verify) AND a superseding correction is appended after verification.
    const originalAt = kinds.indexOf("assistant_message");
    const verifyAt = kinds.indexOf("verification");
    const correctedAt = kinds.indexOf("assistant_message_corrected");
    expect(originalAt).toBeGreaterThanOrEqual(0);
    expect(originalAt).toBeLessThan(verifyAt); // order unchanged: assistant_message still precedes verification
    expect(verifyAt).toBeLessThan(correctedAt); // the correction trails the verdict it answers
    const original = log.find((e) => e.kind === "assistant_message");
    const corrected = log.find((e) => e.kind === "assistant_message_corrected");
    expect((original?.data as { text?: string }).text).toBe(OVERCLAIM);
    expect((corrected?.data as { text?: string }).text).toBe(HONEST);

    // Streaming: the overclaim streamed live, then a delta_reset told clients to discard it.
    expect(deltas).toContain(OVERCLAIM);
    const reset = events.find((e) => e.kind === "delta_reset");
    expect(reset).toBeDefined();
    expect((reset?.data as { reason?: string }).reason).toBe("honesty_correction");
  });

  test("the next turn is fed the corrected text, not the overclaim (compounding is gone)", async () => {
    const provider = routingProvider(
      [
        call("c1", "files_search", { query: "notes" }),
        { content: OVERCLAIM, toolCalls: [] },
        { content: "Earlier I could not save it, as I said.", toolCalls: [] },
      ],
      { content: "VERDICT: contradicted | CONFIDENCE: high | NOTE: claimed success after failure", toolCalls: [] },
      { content: HONEST, toolCalls: [] },
    );
    await runTurn(services(provider), "turn2", "save the note");
    await runTurn(services(provider), "turn2", "what did you just do?");

    // The follow-up turn's main call is the last one with no verifier/correction system prompt.
    const mainCalls = provider.calls.filter(
      (c) => !systemOf(c).includes("verifier guarding against silent failure") &&
        !systemOf(c).includes("Rewrite your final answer to be strictly honest"),
    );
    const followUp = mainCalls[mainCalls.length - 1]!;
    const replayed = JSON.stringify(followUp.messages);
    expect(replayed).toContain("the write failed"); // the honest rewrite is what the model now reads back
    expect(replayed).not.toContain("Done. The note was saved"); // the overclaim never re-enters context
  });

  test("a verified turn adds no correction event and no delta_reset (regression: unchanged)", async () => {
    const ANSWER = "I found your notes - they say buy milk.";
    const provider = routingProvider(
      [call("c1", "files_search", { query: "notes" }), { content: ANSWER, toolCalls: [] }],
      { content: "VERDICT: verified | CONFIDENCE: high | NOTE: matches the search", toolCalls: [] },
      { content: "unused", toolCalls: [] },
    );
    const events: Array<{ kind: string; data: Json }> = [];
    const deltas: string[] = [];
    const result = await runTurn(
      services(provider, { onEvent: (kind, data) => events.push({ kind, data }), onDelta: (text) => deltas.push(text) }),
      "turn3",
      "find my notes",
    );

    expect(result.reply).toBe(ANSWER);
    const log = await readEvents(dir, "turn3");
    expect(log.some((e) => e.kind === "assistant_message_corrected")).toBe(false);
    expect(events.some((e) => e.kind === "delta_reset")).toBe(false);
    // The streamed answer is exactly the final reply - nothing was retracted or re-streamed.
    expect(deltas).toEqual([ANSWER]);
    // The durable assistant_message carries the answer verbatim.
    expect((log.find((e) => e.kind === "assistant_message")?.data as { text?: string }).text).toBe(ANSWER);
  });
});
