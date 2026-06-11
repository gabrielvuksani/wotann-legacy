import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { appendEvent } from "../../sessions/store";

// The wire shape sessions.list returns per conversation. This guards the full contract: a field
// added to SessionSummary must be carried through the RPC mapping, not just the pure projection
// (a per-session model that the pure summary carried but the RPC dropped is exactly what slipped
// past once - the pill would silently forget the choice on reopen).
interface SessionWire {
  readonly id: string;
  readonly accessLevel: string;
  readonly projectId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly provider: string | null;
  readonly lastClient: { readonly surface: string; readonly deviceName?: string } | null;
}

describe("rpc/sessions.list wire shape", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-sessions-rpc-"));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(home, "sessions"),
        workspaceRoot: home,
      },
      turns: createTurnHub(),
    };
  }

  test("carries each conversation's model, effort, access level, and project", async () => {
    const dir = join(home, "sessions");
    await appendEvent(dir, "s1", { kind: "model_set", data: { model: "gpt-5.5-codex", effort: "high", provider: "ollama" } });
    await appendEvent(dir, "s1", { kind: "access_set", data: { level: "full" } });
    await appendEvent(dir, "s1", { kind: "project_assigned", data: { projectId: "p1" } });
    await appendEvent(dir, "s1", { kind: "user_message", data: { text: "build it", client: { surface: "ios", deviceName: "Gabriel's iPhone" } } });

    const res = await dispatch({ id: "x", method: "sessions.list", params: {} }, ctx());
    if (!res.ok) throw new Error("sessions.list failed");
    const sessions = (res.result as unknown as { sessions: SessionWire[] }).sessions;
    const s1 = sessions.find((s) => s.id === "s1");
    expect(s1).toBeDefined();
    expect(s1?.model).toBe("gpt-5.5-codex");
    expect(s1?.effort).toBe("high");
    expect(s1?.provider).toBe("ollama");
    expect(s1?.accessLevel).toBe("full");
    expect(s1?.projectId).toBe("p1");
    expect(s1?.lastClient).toEqual({ surface: "ios", deviceName: "Gabriel's iPhone" });
  });

  test("a plain conversation reports null model and effort (the provider default)", async () => {
    const dir = join(home, "sessions");
    await appendEvent(dir, "s2", { kind: "user_message", data: { text: "hi" } });

    const res = await dispatch({ id: "x", method: "sessions.list", params: {} }, ctx());
    if (!res.ok) throw new Error("sessions.list failed");
    const s2 = (res.result as unknown as { sessions: SessionWire[] }).sessions.find((s) => s.id === "s2");
    expect(s2?.model).toBeNull();
    expect(s2?.effort).toBeNull();
    expect(s2?.provider).toBeNull();
    expect(s2?.accessLevel).toBe("ask");
    expect(s2?.lastClient).toBeNull();
  });
});
