import { test, expect, describe } from "bun:test";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import type { ProviderInfo } from "../../providers/status";

function ctx(providerInfo?: ProviderInfo): RpcContext {
  return {
    services: {
      provider: scriptedProvider([]),
      ...(providerInfo ? { providerInfo } : {}),
      registry: defaultRegistry(),
      sessionsDir: "/tmp/agentic-auth-test",
      workspaceRoot: "/tmp/agentic-auth-test",
    },
    turns: createTurnHub(),
  };
}

describe("rpc/auth.status", () => {
  test("reports ready with the active provider and model when signed in", async () => {
    const res = await dispatch(
      { id: "x", method: "auth.status", params: {} },
      ctx({ kind: "chatgpt-subscription", model: "gpt-5.5" }),
    );
    if (!res.ok) throw new Error("auth.status failed");
    const r = res.result as { ready: boolean; provider: string; model: string; label: string };
    expect(r.ready).toBe(true);
    expect(r.provider).toBe("chatgpt-subscription");
    expect(r.model).toBe("gpt-5.5");
    expect(r.label).toBe("ChatGPT");
  });

  test("reports not-ready when the daemon is running but not signed in", async () => {
    const res = await dispatch({ id: "x", method: "auth.status", params: {} }, ctx());
    if (!res.ok) throw new Error("auth.status failed");
    const r = res.result as { ready: boolean; provider: string | null };
    expect(r.ready).toBe(false);
    expect(r.provider).toBeNull();
  });
});
