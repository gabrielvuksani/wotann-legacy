import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import type { ModelProvider } from "../providers/types";
import { defaultRegistry } from "../tools/index";
import { readEvents } from "../sessions/store";

describe("runtime/driver model error replies", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
    };
  }

  test("a short provider-stated reset is waited out and the retry succeeds", async () => {
    let calls = 0;
    const provider: ModelProvider = {
      id: "briefly-limited",
      async complete() {
        calls += 1;
        if (calls === 1) {
          throw new Error('request failed: 429 Too Many Requests {"error":{"type":"rate_limit","resets_in_seconds":1}}');
        }
        return { content: "after the wait", toolCalls: [] };
      },
    };
    const result = await runTurn(services(provider), "turnShortReset", "hi");
    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
    expect(result.reply).toBe("after the wait");
  });

  test("a subscription rate-limit error does not leak raw provider JSON into chat", async () => {
    let calls = 0;
    const provider: ModelProvider = {
      id: "limited",
      async complete() {
        calls += 1;
        throw new Error(
          'subscription request failed: 429 Too Many Requests {"error":{"type":"usage_limit_reached","message":"The usage limit has been reached","plan_type":"plus","resets_in_seconds":3600}}',
        );
      },
    };
    const result = await runTurn(services(provider), "turnLimit", "hi");
    expect(result.ok).toBe(false);
    // The provider said the limit resets in an hour: retrying now is pure waste, so the
    // driver answers honestly on the FIRST failure instead of burning blind retries.
    expect(calls).toBe(1);
    expect(result.reply).toContain("usage limit");
    expect(result.reply).toContain("about 1 hour");
    expect(result.reply).not.toContain("{");
    expect(result.reply).not.toContain("resets_in_seconds");
    const err = (await readEvents(dir, "turnLimit")).find((e) => e.kind === "error");
    expect(JSON.stringify(err?.data)).toContain("resets_in_seconds"); // raw diagnostics stay in the log
  });
});
