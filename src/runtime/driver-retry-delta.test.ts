import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Json } from "../shared/json";
import { ProviderAuthError } from "../providers/errors";
import { scriptedProvider } from "../providers/scripted";
import type { ModelProvider } from "../providers/types";
import { readEvents } from "../sessions/store";
import { defaultRegistry } from "../tools";
import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";

describe("runtime/driver retry delta reset", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-retry-delta-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-retry-deltaws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, events: Array<{ kind: string; data: Json }>, deltas: string[]): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
      onEvent: (kind, data) => events.push({ kind, data }),
      onDelta: (text) => deltas.push(text),
    };
  }

  test("resets streamed text from a failed attempt before retrying", async () => {
    let calls = 0;
    const provider: ModelProvider = {
      id: "streaming-flaky",
      async complete(_request, opts) {
        calls += 1;
        if (calls === 1) {
          opts?.onDelta?.("stale draft ");
          throw new Error("503 Service Unavailable");
        }
        opts?.onDelta?.("final answer");
        return { content: "final answer", toolCalls: [] };
      },
    };
    const events: Array<{ kind: string; data: Json }> = [];
    const deltas: string[] = [];
    const result = await runTurn(services(provider, events, deltas), "turnRetryDelta", "hi");

    expect(result.ok).toBe(true);
    expect(result.reply).toBe("final answer");
    expect(deltas).toEqual(["stale draft ", "final answer"]);
    expect(events.map((event) => event.kind)).toContain("delta_reset");
    expect(events.find((event) => event.kind === "delta_reset")?.data).toMatchObject({
      reason: "model_retry",
      attempt: 1,
      chars: "stale draft ".length,
    });
  });

  test("a same-message retry does not append user_message twice", async () => {
    const failing: ModelProvider = {
      id: "failing-auth",
      async complete() {
        throw new ProviderAuthError("token revoked");
      },
    };
    const base = { registry: defaultRegistry(), sessionsDir: dir, workspaceRoot: ws };
    const first = await runTurn({ ...base, provider: failing }, "retry-auth", "hello again");
    expect(first.errorKind).toBe("auth");

    // The reactive re-login path retries the same message with reuseLoggedUserMessage set.
    const second = await runTurn(
      { ...base, provider: scriptedProvider([{ content: "Welcome back.", toolCalls: [] }]), reuseLoggedUserMessage: true },
      "retry-auth",
      "hello again",
    );
    expect(second.ok).toBe(true);
    const events = await readEvents(dir, "retry-auth");
    expect(events.filter((event) => event.kind === "user_message")).toHaveLength(1);
  });
});
