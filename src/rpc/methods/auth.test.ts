import { test, expect, describe } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import type { ProviderInfo } from "../../providers/status";
import type { AuthSession, LoginPhase } from "../../providers/auth-session";
import { unconfiguredProvider } from "../../providers/unconfigured";
import { readProviderStoreSync } from "../../providers/store";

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
    refresh: () => true,
    liveModels: async () => null,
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

describe("rpc/auth.useApiKey and auth.usePlan", () => {
  test("persists the explicit choice owner-only, adopts live, and reverts to plan", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-auth-choice-"));
    const choicePath = join(dir, "provider.json");
    let refreshed = 0;
    const auth = fakeAuth({ refresh: () => { refreshed += 1; return true; } });
    const rpcCtx: RpcContext = {
      services: {
        provider: scriptedProvider([]),
        auth,
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: dir,
        providerChoicePath: choicePath,
      },
      turns: createTurnHub(),
    };
    try {
      const set = await dispatch(
        { id: "k", method: "auth.useApiKey", params: { provider: "gemini", apiKey: "g-key-paste" } },
        rpcCtx,
      );
      expect(set.ok).toBe(true);
      expect(refreshed).toBe(1);
      expect(readProviderStoreSync(choicePath)).toEqual({
        version: 2,
        active: "gemini",
        providers: { gemini: { kind: "gemini", apiKey: "g-key-paste", model: "gemini-3.5-flash" } },
      });
      expect((await stat(choicePath)).mode & 0o777).toBe(0o600);

      const revert = await dispatch({ id: "p", method: "auth.usePlan", params: {} }, rpcCtx);
      expect(revert.ok).toBe(true);
      expect(refreshed).toBe(2);
      // The key SURVIVES the revert now - only `active` moved to the plan.
      expect(readProviderStoreSync(choicePath)).toEqual({
        version: 2,
        active: "chatgpt-subscription",
        providers: {
          gemini: { kind: "gemini", apiKey: "g-key-paste", model: "gemini-3.5-flash" },
          "chatgpt-subscription": { kind: "chatgpt-subscription" },
        },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("fills the provider's catalog default model when none is given (nvidia)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-auth-choice-"));
    const choicePath = join(dir, "provider.json");
    const rpcCtx: RpcContext = {
      services: {
        provider: scriptedProvider([]),
        auth: fakeAuth(),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: dir,
        providerChoicePath: choicePath,
      },
      turns: createTurnHub(),
    };
    try {
      const set = await dispatch(
        { id: "n", method: "auth.useApiKey", params: { provider: "nvidia", apiKey: "nvapi-paste" } },
        rpcCtx,
      );
      expect(set.ok).toBe(true);
      expect(readProviderStoreSync(choicePath)).toEqual({
        version: 2,
        active: "nvidia",
        providers: { nvidia: { kind: "nvidia", apiKey: "nvapi-paste", model: "nvidia/nemotron-3-ultra-550b-a55b" } },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("rpc/auth.useApiKey local providers", () => {
  test("a keyless LM Studio switch with an explicit model persists and adopts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-auth-local-"));
    const choicePath = join(dir, "provider.json");
    const auth = fakeAuth({ refresh: () => true });
    const rpcCtx: RpcContext = {
      services: {
        provider: scriptedProvider([]),
        auth,
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: dir,
        providerChoicePath: choicePath,
      },
      turns: createTurnHub(),
    };
    try {
      const set = await dispatch(
        { id: "l", method: "auth.useApiKey", params: { provider: "lmstudio", model: "llama-3.3-8b" } },
        rpcCtx,
      );
      expect(set.ok).toBe(true);
      expect(readProviderStoreSync(choicePath)).toEqual({
        version: 2,
        active: "lmstudio",
        providers: { lmstudio: { kind: "lmstudio", model: "llama-3.3-8b" } },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a hosted provider still requires the key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-auth-keyless-"));
    const rpcCtx: RpcContext = {
      services: {
        provider: scriptedProvider([]),
        auth: fakeAuth(),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: dir,
        providerChoicePath: join(dir, "provider.json"),
      },
      turns: createTurnHub(),
    };
    try {
      const refused = await dispatch({ id: "x", method: "auth.useApiKey", params: { provider: "nvidia" } }, rpcCtx);
      expect(refused.ok).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("rpc/auth.installCli failure reasons", () => {
  test("a failed install carries the session's reason; a missing service says sign-in is unavailable", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-install-reason-"));
    const base = {
      provider: scriptedProvider([]),
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: dir,
    };
    try {
      const failing: RpcContext = {
        services: { ...base, auth: fakeAuth({ installCli: async () => false, error: () => "no network" }) },
        turns: createTurnHub(),
      };
      const failed = await dispatch({ id: 1, method: "auth.installCli", params: {} }, failing);
      expect(failed.ok).toBe(true);
      if (failed.ok) expect(failed.result).toEqual({ ok: false, reason: "no network" });

      const absent: RpcContext = { services: { ...base }, turns: createTurnHub() };
      const unavailable = await dispatch({ id: 2, method: "auth.installCli", params: {} }, absent);
      expect(unavailable.ok).toBe(true);
      if (unavailable.ok) expect((unavailable.result as { reason?: string }).reason).toContain("isn't available");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
