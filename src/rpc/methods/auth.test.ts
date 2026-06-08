import { test, expect, describe } from "bun:test";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import type { ProviderInfo } from "../../providers/status";
import type { AuthSession, LoginPhase } from "../../providers/auth-session";
import { unconfiguredProvider } from "../../providers/unconfigured";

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

// A controllable stand-in for the live sign-in session, so the auth methods can be tested without a
// real codex login. Each field defaults to a signed-out-but-ready-to-sign-in session.
function fakeAuth(over: Partial<AuthSession> = {}): AuthSession {
  return {
    current: () => ({ provider: unconfiguredProvider(), info: undefined }),
    cliAvailable: () => true,
    phase: (): LoginPhase => "idle",
    error: () => undefined,
    signIn: async () => ({ ok: true }),
    installCli: async () => true,
    ...over,
  };
}

function ctxWithAuth(auth: AuthSession): RpcContext {
  return {
    services: {
      provider: scriptedProvider([]),
      auth,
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

  test("says the browser is open while a sign-in is in progress", async () => {
    const res = await dispatch(
      { id: "x", method: "auth.status", params: {} },
      ctxWithAuth(fakeAuth({ phase: (): LoginPhase => "pending" })),
    );
    if (!res.ok) throw new Error("auth.status failed");
    const r = res.result as { ready: boolean; phase: string; detail: string };
    expect(r.ready).toBe(false);
    expect(r.phase).toBe("pending");
    expect(r.detail).toContain("browser");
  });

  test("surfaces the failure reason when a sign-in did not finish", async () => {
    const res = await dispatch(
      { id: "x", method: "auth.status", params: {} },
      ctxWithAuth(fakeAuth({ phase: (): LoginPhase => "failed", error: () => "Sign-in didn't finish. Try again." })),
    );
    if (!res.ok) throw new Error("auth.status failed");
    const r = res.result as { phase: string; detail: string };
    expect(r.phase).toBe("failed");
    expect(r.detail).toContain("didn't finish");
  });
});

describe("rpc/auth.login", () => {
  test("starts the browser sign-in when the helper is available", async () => {
    let signInCalls = 0;
    const auth = fakeAuth({ signIn: async () => { signInCalls++; return { ok: true }; } });
    const res = await dispatch({ id: "x", method: "auth.login", params: {} }, ctxWithAuth(auth));
    if (!res.ok) throw new Error("auth.login failed");
    expect(res.result).toEqual({ started: true });
    expect(signInCalls).toBe(1);
  });

  test("can start the official access-token-from-env sign-in without a secret param", async () => {
    let opts: { accessTokenFromEnv?: boolean } | undefined;
    const auth = fakeAuth({
      signIn: async (o) => {
        opts = o;
        return { ok: true };
      },
    });
    const res = await dispatch(
      { id: "x", method: "auth.login", params: { accessTokenFromEnv: true } },
      ctxWithAuth(auth),
    );
    if (!res.ok) throw new Error("auth.login failed");
    expect(res.result).toEqual({ started: true });
    expect(opts).toEqual({ accessTokenFromEnv: true });
  });

  test("reports needsCli and never starts a sign-in when the helper is missing", async () => {
    let signInCalls = 0;
    const auth = fakeAuth({
      cliAvailable: () => false,
      signIn: async () => { signInCalls++; return { ok: true }; },
    });
    const res = await dispatch({ id: "x", method: "auth.login", params: {} }, ctxWithAuth(auth));
    if (!res.ok) throw new Error("auth.login failed");
    expect(res.result).toEqual({ started: false, needsCli: true });
    expect(signInCalls).toBe(0);
  });
});

describe("rpc/auth.installCli", () => {
  test("installs the sign-in helper and reports success", async () => {
    let installs = 0;
    const auth = fakeAuth({ installCli: async () => { installs++; return true; } });
    const res = await dispatch({ id: "x", method: "auth.installCli", params: {} }, ctxWithAuth(auth));
    if (!res.ok) throw new Error("auth.installCli failed");
    expect(res.result).toEqual({ ok: true });
    expect(installs).toBe(1);
  });
});
