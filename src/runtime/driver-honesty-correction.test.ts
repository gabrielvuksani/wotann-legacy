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
import { openMemoryStore } from "../memory/store";
import { readEvents } from "../sessions/store";

// The real dogfood failure: a confident success claim after the steps FAILED.
const OVERCLAIM = "Done. TextEdit was opened, the note text was entered, and the document was closed.";
const HONEST_REWRITE =
  "I tried to open TextEdit and enter the note, but those steps failed, so nothing was saved or closed. Want me to try again?";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

function systemOf(request: CompletionRequest): string {
  const sys = request.messages.find((m) => m.role === "system");
  return sys !== undefined && typeof sys.content === "string" ? sys.content : "";
}

interface RoutingScript {
  /** FIFO replies for the main turn (the calls that carry tools). */
  readonly main: readonly ModelResponse[];
  /** Reply for the second-model verification call. */
  readonly verdict: ModelResponse;
  /** Reply (or thrower) for the honesty-correction call. Optional: defaults to empty. */
  readonly correct?: ModelResponse | (() => ModelResponse);
}

interface RoutingProvider extends ModelProvider {
  readonly calls: readonly CompletionRequest[];
}

/**
 * Routes by the system prompt so the verification and the correction calls (both tool-less) can be
 * scripted - and made to throw - independently, while the main turn replies stay FIFO.
 */
function routingProvider(script: RoutingScript): RoutingProvider {
  const calls: CompletionRequest[] = [];
  let mainIndex = 0;
  return {
    id: "routing",
    calls,
    async complete(request: CompletionRequest): Promise<ModelResponse> {
      calls.push(request);
      const system = systemOf(request);
      if (system.includes("verifier guarding against silent failure")) return script.verdict;
      if (system.includes("Rewrite your final answer to be strictly honest")) {
        const c = script.correct ?? { content: "", toolCalls: [] };
        return typeof c === "function" ? c() : c;
      }
      const reply = script.main[mainIndex] ?? { content: "", toolCalls: [] };
      mainIndex += 1;
      return reply;
    },
  };
}

describe("runtime/driver honesty correction", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-honesty-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-honesty-ws-"));
    await writeFile(join(ws, "notes.md"), "buy milk", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, extra?: Partial<RuntimeServices>): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
      verify: true,
      ...extra,
    };
  }

  test("rewrites a contradicted overclaim into an honest answer and returns the rewrite", async () => {
    const provider = routingProvider({
      main: [call("c1", "files_search", { query: "notes" }), { content: OVERCLAIM, toolCalls: [] }],
      verdict: { content: "VERDICT: contradicted | CONFIDENCE: high | NOTE: claimed success after failure", toolCalls: [] },
      correct: { content: HONEST_REWRITE, toolCalls: [] },
    });
    const memory = openMemoryStore(join(dir, "memory.db"));
    try {
      const kinds: string[] = [];
      const result = await runTurn(
        services(provider, {
          memory,
          extractMemory: async () => [{ kind: "fact", text: "Your note app is TextEdit" }],
          onEvent: (kind) => kinds.push(kind),
        }),
        "turnContradicted",
        "open TextEdit, type the note, and close it",
      );

      // The headline shown to the user is the honest rewrite, NOT the overclaim.
      expect(result.ok).toBe(true);
      expect(result.reply).toBe(HONEST_REWRITE);
      expect(result.reply).not.toContain("Done. TextEdit was opened");
      // The verdict still rides along so the "Evidence conflict" badge stays visible.
      expect(result.verdict?.verdict).toBe("contradicted");
      // The unreliable turn never launders facts into durable memory.
      expect(memory.search("TextEdit")).toEqual([]);
      expect(kinds).not.toContain("memory_captured");
      // A diagnostic honesty_correction event records that the rewrite happened (lengths only).
      const events = await readEvents(dir, "turnContradicted");
      const corrections = events.filter((e) => e.kind === "honesty_correction");
      expect(corrections).toHaveLength(1);
      expect((corrections[0]?.data as { ok?: unknown }).ok).toBe(true);
      expect((corrections[0]?.data as { correctedLength?: unknown }).correctedLength).toBe(HONEST_REWRITE.length);
      // Exactly one verification ran (the correction is not a verification rerun).
      expect(events.filter((e) => e.kind === "verification")).toHaveLength(1);
    } finally {
      memory.close();
    }
  });

  test("leaves a verified answer unchanged and still captures memory", async () => {
    const ANSWER = "I found your notes - they say buy milk.";
    const provider = routingProvider({
      main: [call("c1", "files_search", { query: "notes" }), { content: ANSWER, toolCalls: [] }],
      verdict: { content: "VERDICT: verified | CONFIDENCE: high | NOTE: matches the search", toolCalls: [] },
      // If the correction pass ever ran on a verified turn, this would blow up the test.
      correct: () => { throw new Error("correction must not run on a verified turn"); },
    });
    const memory = openMemoryStore(join(dir, "memory.db"));
    try {
      const kinds: string[] = [];
      const result = await runTurn(
        services(provider, {
          memory,
          extractMemory: async () => [{ kind: "fact", text: "Your notes live in notes.md" }],
          onEvent: (kind) => kinds.push(kind),
        }),
        "turnVerified",
        "find my notes",
      );

      expect(result.reply).toBe(ANSWER);
      expect(result.verdict?.verdict).toBe("verified");
      expect(memory.search("notes.md").map((m) => m.text)).toEqual(["Your notes live in notes.md"]);
      expect(kinds.filter((k) => k === "memory_captured")).toHaveLength(1);
      const events = await readEvents(dir, "turnVerified");
      expect(events.some((e) => e.kind === "honesty_correction")).toBe(false);
    } finally {
      memory.close();
    }
  });

  test("fail-safe: a correction call that throws yields an honest banner, never the bare overclaim", async () => {
    const provider = routingProvider({
      main: [call("c1", "files_search", { query: "notes" }), { content: OVERCLAIM, toolCalls: [] }],
      verdict: { content: "VERDICT: contradicted | CONFIDENCE: high | NOTE: claimed success after failure", toolCalls: [] },
      correct: () => { throw new Error("model down"); },
    });
    const result = await runTurn(services(provider), "turnCorrectionThrew", "open TextEdit and close it");

    expect(result.verdict?.verdict).toBe("contradicted");
    // Never the bare overclaim as the headline...
    expect(result.reply.startsWith(OVERCLAIM)).toBe(false);
    // ...the deterministic honest banner leads, with the original kept below for context.
    expect(result.reply).toContain("could not confirm this");
    expect(result.reply).toContain(OVERCLAIM);

    const events = await readEvents(dir, "turnCorrectionThrew");
    const corrections = events.filter((e) => e.kind === "honesty_correction");
    expect(corrections).toHaveLength(1);
    expect((corrections[0]?.data as { ok?: unknown }).ok).toBe(false);
  });

  test("fail-safe: an empty correction is treated as failure, not a blank success", async () => {
    const provider = routingProvider({
      main: [call("c1", "files_search", { query: "notes" }), { content: OVERCLAIM, toolCalls: [] }],
      verdict: { content: "VERDICT: contradicted | CONFIDENCE: high | NOTE: claimed success after failure", toolCalls: [] },
      correct: { content: "   ", toolCalls: [] },
    });
    const result = await runTurn(services(provider), "turnCorrectionEmpty", "open TextEdit and close it");

    expect(result.reply).toContain("could not confirm this");
    expect(result.reply).toContain(OVERCLAIM);
    expect(result.reply.startsWith(OVERCLAIM)).toBe(false);
  });
});
