import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { scriptedProvider } from "../providers/scripted";
import type { ModelProvider } from "../providers/types";
import type { ModelResponse } from "../core/types";
import type { Json } from "../shared/json";
import { createRegistry, defineTool } from "../tools/index";
import { readEvents } from "../sessions/store";
import { openMemoryStore } from "../memory/store";
import { composeSystemPrompt } from "./brain";
import { DEFAULT_PERSONA } from "../persona/defaults";

// What the model's working context contains for a turn: the memory the prompt was seeded
// with, and the bound on tool output riding the live message list.

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

describe("runtime/driver working context", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-sess-ctx-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-ws-ctx-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, extra: Partial<RuntimeServices> = {}): RuntimeServices {
    return {
      provider,
      registry: createRegistry([]),
      sessionsDir: dir,
      workspaceRoot: ws,
      ...extra,
    };
  }

  test("composeSystemPrompt seeds the system message with memory recalled for this turn", async () => {
    const memory = openMemoryStore(join(dir, "mem-seed.db"));
    try {
      memory.remember({ kind: "profile", text: "Your name is Gabriel", source: "seed" });
      const provider = scriptedProvider([{ content: "Hi Gabriel!", toolCalls: [] }]);
      const svc = services(provider, {
        composeSystemPrompt: composeSystemPrompt(DEFAULT_PERSONA, "operational rules", memory),
        memory,
      });
      await runTurn(svc, "turnSeed", "hello");
      expect(provider.calls[0]?.messages[0]?.role).toBe("system");
      expect(provider.calls[0]?.messages[0]?.content ?? "").toContain("Your name is Gabriel");
      const recalled = (await readEvents(dir, "turnSeed")).find((event) => event.kind === "memory_recalled");
      expect(recalled?.data).toMatchObject({
        profileCount: 1,
        relevantCount: 0,
        totalCount: 1,
        memories: [{ kind: "profile", text: "Your name is Gabriel", origin: "profile" }],
      });
    } finally {
      memory.close();
    }
  });

  test("a model with no effort ladder gets no effort knob, and the session rides as the cache key", async () => {
    let captured: { effort?: string; cacheKey?: string } | undefined;
    const provider: ModelProvider = {
      id: "capture",
      async complete(_request, opts) {
        captured = { ...(opts?.effort ? { effort: opts.effort } : {}), ...(opts?.cacheKey ? { cacheKey: opts.cacheKey } : {}) };
        return { content: "ok", toolCalls: [] };
      },
    };
    // kimi-k2.5 is catalog-known with an empty effort ladder: sending reasoning_effort to it
    // is a knob the model cannot turn, and some gateways reject unknown fields outright.
    await runTurn(
      services(provider, { providerInfo: { kind: "nvidia", model: "moonshotai/kimi-k2.5" } }),
      "turnNoEffort",
      "hello",
    );
    expect(captured?.effort).toBeUndefined();
    expect(captured?.cacheKey).toBe("turnNoEffort");
  });

  test("a huge tool result is clipped in the model's working context but kept whole in the log", async () => {
    const huge = "A".repeat(30_000) + " THE-MIDDLE-MARKER " + "Z".repeat(30_000);
    const bigRead = defineTool({
      name: "big_read",
      description: "returns a very large read result",
      risk: "safe",
      schema: z.object({}),
      async run() {
        return { ok: true, content: huge };
      },
    });
    const provider = scriptedProvider([
      call("c1", "big_read"),
      { content: "done", toolCalls: [] },
    ]);
    const result = await runTurn(services(provider, { registry: createRegistry([bigRead]) }), "turnBig", "read it");
    expect(result.ok).toBe(true);
    // The model's working context carries head+tail, not the whole 60k blob...
    const toolMsg = provider.calls[1]?.messages.find((m) => m.role === "tool");
    expect(toolMsg?.content ?? "").toContain("chars omitted");
    expect(toolMsg?.content ?? "").not.toContain("THE-MIDDLE-MARKER");
    expect((toolMsg?.content ?? "").length).toBeLessThan(30_000);
    // ...while the durable receipt keeps every byte for the UI and audit trail.
    const logged = (await readEvents(dir, "turnBig")).find((event) => event.kind === "tool_result");
    expect((logged?.data as { content?: string }).content).toBe(huge);
  });

  test("the verifier judges against the SAME clip the model saw, not a narrower one", async () => {
    // The sentinel sits ~12k chars from the end: beyond the old 8k verifier tail, inside the
    // 18k tail the model context keeps. A verifier fed less than the model can return false
    // "unverified" on long reads - this pins evidence parity between the two readers.
    const huge = "A".repeat(30_000) + " DEEP-TAIL-EVIDENCE " + "Z".repeat(12_000);
    const bigRead = defineTool({
      name: "big_read",
      description: "returns a very large read result",
      risk: "safe",
      schema: z.object({}),
      async run() {
        return { ok: true, content: huge };
      },
    });
    const provider = scriptedProvider([
      call("c1", "big_read"),
      { content: "The page mentions deep tail evidence.", toolCalls: [] },
      { content: "VERDICT: verified | CONFIDENCE: high | NOTE: consistent with the read", toolCalls: [] },
    ]);
    const result = await runTurn(
      services(provider, { registry: createRegistry([bigRead]), verify: true }),
      "turnVerifyParity",
      "read it",
    );
    expect(result.ok).toBe(true);
    const verifyCall = provider.calls[2];
    const evidence = verifyCall?.messages.find((m) => m.role === "user")?.content ?? "";
    expect(evidence).toContain("DEEP-TAIL-EVIDENCE");
  });
});
