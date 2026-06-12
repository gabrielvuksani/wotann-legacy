import { describe, expect, test } from "bun:test";
import { createAuthSession } from "./auth-session";
import type { ProviderConfig } from "./factory";

const present = () => "/usr/local/bin/codex";
const absent = () => null;
const exitsWith = (code: number) => () => ({ exited: Promise.resolve(code) });

describe("providers/auth-session", () => {
  test("before sign-in it reports the unconfigured provider and no info", () => {
    const session = createAuthSession({ initialConfig: null, resolve: () => null });
    expect(session.current().provider.id).toBe("unconfigured");
    expect(session.current().info).toBeUndefined();
    expect(session.phase()).toBe("idle");
  });

  test("a session built from an existing login reports that provider immediately", () => {
    const config: ProviderConfig = { kind: "openai-compatible", apiKey: "sk-boot", model: "gpt-4o-mini" };
    const session = createAuthSession({ initialConfig: config, resolve: () => config });
    expect(session.current().provider.id).not.toBe("unconfigured");
    expect(session.current().info).toEqual({ kind: "openai-compatible", model: "gpt-4o-mini" });
  });

  test("signing in re-resolves the live provider after a successful login", async () => {
    const signedIn: ProviderConfig = { kind: "openai-compatible", apiKey: "sk-new", model: "gpt-4o-mini" };
    const session = createAuthSession({
      initialConfig: null,
      resolve: () => signedIn,
      loginDeps: { locate: present, spawn: exitsWith(0) },
    });
    const outcome = await session.signIn();
    expect(outcome.ok).toBe(true);
    expect(session.phase()).toBe("ready");
    expect(session.current().provider.id).not.toBe("unconfigured");
    expect(session.current().info).toEqual({ kind: "openai-compatible", model: "gpt-4o-mini" });
  });

  test("it reports needsCli and never spawns when the codex CLI is absent", async () => {
    let spawned = false;
    const session = createAuthSession({
      initialConfig: null,
      resolve: () => null,
      loginDeps: { locate: absent, spawn: () => { spawned = true; return { exited: Promise.resolve(0) }; } },
    });
    expect(session.cliAvailable()).toBe(false);
    const outcome = await session.signIn();
    expect(outcome.ok).toBe(false);
    expect(outcome.needsCli).toBe(true);
    expect(spawned).toBe(false);
    expect(session.current().info).toBeUndefined();
  });

  test("a login that does not complete leaves the provider unchanged and the phase failed", async () => {
    const session = createAuthSession({
      initialConfig: null,
      resolve: () => ({ kind: "openai-compatible", apiKey: "x", model: "m" }),
      loginDeps: { locate: present, spawn: exitsWith(1) },
    });
    const outcome = await session.signIn();
    expect(outcome.ok).toBe(false);
    expect(session.phase()).toBe("failed");
    expect(session.current().provider.id).toBe("unconfigured");
    expect(session.current().info).toBeUndefined();
  });
});

describe("auth session live models", () => {
  test("caches served ids per provider and resets the cache on adopt", async () => {
    let calls = 0;
    let resolved: import("./factory").ProviderConfig = { kind: "openai-compatible", apiKey: "sk-x", model: "gpt-5.5" };
    const fakeFetch = ((url: string | URL | Request) => {
      calls += 1;
      const body = String(url).includes("generativelanguage")
        ? { models: [{ name: "models/gemini-3.5-flash", supportedGenerationMethods: ["generateContent"] }] }
        : { data: [{ id: "gpt-5.5" }] };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    }) as unknown as typeof fetch;
    const session = createAuthSession({
      initialConfig: resolved,
      resolve: () => resolved,
      fetchImpl: fakeFetch,
    });
    expect(await session.liveModels()).toEqual(["gpt-5.5"]);
    expect(await session.liveModels()).toEqual(["gpt-5.5"]);
    expect(calls).toBe(1); // second ask served from cache
    resolved = { kind: "gemini", apiKey: "AIza-x", model: "gemini-3.5-flash" };
    expect(session.refresh()).toBe(true);
    expect(await session.liveModels()).toEqual(["gemini-3.5-flash"]);
    expect(calls).toBe(2); // the switch reset the cache
  });

  test("an unconfigured session lists nothing", async () => {
    const session = createAuthSession({ initialConfig: null, resolve: () => null });
    expect(await session.liveModels()).toBeNull();
  });

  test("an expired successful listing serves stale-while-revalidate instead of blocking", async () => {
    const { setSystemTime } = await import("bun:test");
    let calls = 0;
    let releaseSecond: (() => void) | undefined;
    const fakeFetch = (() => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(new Response(JSON.stringify({ data: [{ id: "gpt-5.5" }] }), { status: 200 }));
      }
      // The refresh hangs (a sleeping server) until the test releases it.
      return new Promise<Response>((resolve) => {
        releaseSecond = () => resolve(new Response(JSON.stringify({ data: [{ id: "gpt-6" }] }), { status: 200 }));
      });
    }) as unknown as typeof fetch;
    const session = createAuthSession({
      initialConfig: { kind: "openai-compatible", apiKey: "sk-x", model: "m" },
      resolve: () => ({ kind: "openai-compatible", apiKey: "sk-x", model: "m" }),
      fetchImpl: fakeFetch,
    });
    try {
      expect(await session.liveModels()).toEqual(["gpt-5.5"]);
      setSystemTime(new Date(Date.now() + 11 * 60_000)); // past the 10min OK TTL
      // The stale listing answers immediately even though the refresh fetch is hanging.
      expect(await session.liveModels()).toEqual(["gpt-5.5"]);
      expect(calls).toBe(2); // the background refresh DID start
      releaseSecond?.();
      await Bun.sleep(1);
      expect(await session.liveModels()).toEqual(["gpt-6"]); // the refresh landed for the next ask
    } finally {
      setSystemTime();
    }
  });
});
