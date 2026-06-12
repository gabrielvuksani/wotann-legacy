import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProviderRouter } from "./router";
import { writeProviderStore } from "./store";

describe("providers/router", () => {
  let dir: string;
  let choicePath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-router-"));
    choicePath = join(dir, "provider.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // Point the plan check at a path inside the temp dir, so the host machine's real codex login
  // never leaks into a test.
  const env = (over: Record<string, string | undefined> = {}) => ({
    AGENT_CODEX_AUTH: join(dir, "auth.json"),
    ...over,
  });

  async function seedStore(): Promise<void> {
    await writeProviderStore(choicePath, {
      version: 2,
      active: "nvidia",
      providers: {
        nvidia: { kind: "nvidia", apiKey: "k-nv", model: "nvidia/nemotron-3-ultra-550b-a55b" },
        ollama: { kind: "ollama", model: "gemma4:e4b", baseUrl: "http://127.0.0.1:11434/v1" },
      },
    });
  }

  test("configFor resolves keyed and local entries; an unstored kind is null", async () => {
    await seedStore();
    const router = createProviderRouter({ choicePath, env: env() });
    expect(router.configFor("nvidia")).toEqual({
      kind: "nvidia",
      apiKey: "k-nv",
      model: "nvidia/nemotron-3-ultra-550b-a55b",
    });
    expect(router.configFor("ollama")).toEqual({
      kind: "ollama",
      model: "gemma4:e4b",
      baseUrl: "http://127.0.0.1:11434/v1",
    });
    expect(router.configFor("gemini")).toBe(null);
    expect(router.configFor("nonsense")).toBe(null);
  });

  test("configFor resolves the plan only when the codex sign-in is present", async () => {
    const router = createProviderRouter({ choicePath, env: env() });
    expect(router.configFor("chatgpt-subscription")).toBe(null);

    await writeFile(join(dir, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "t" } }));
    const signedIn = createProviderRouter({ choicePath, env: env() });
    expect(signedIn.configFor("chatgpt-subscription")).toMatchObject({ kind: "chatgpt-subscription", model: "gpt-5.5" });
  });

  test("providerFor reuses the built client until the stored entry changes", async () => {
    await seedStore();
    const router = createProviderRouter({ choicePath, env: env() });
    const first = router.providerFor("ollama");
    const again = router.providerFor("ollama");
    expect(again?.provider).toBe(first!.provider);
    expect(first?.info).toEqual({ kind: "ollama", model: "gemma4:e4b" });

    // A Settings rewrite (new model) must swap the client on the next resolve.
    await writeProviderStore(choicePath, {
      version: 2,
      active: "nvidia",
      providers: { ollama: { kind: "ollama", model: "qwen3:8b", baseUrl: "http://127.0.0.1:11434/v1" } },
    });
    const rebuilt = router.providerFor("ollama");
    expect(rebuilt?.provider).not.toBe(first!.provider);
    expect(rebuilt?.info).toEqual({ kind: "ollama", model: "qwen3:8b" });
    expect(router.providerFor("nvidia")).toBe(null); // removed from the store, no stale client served
  });

  test("liveModelsFor lists over the entry's own wire, caches hits, and refetches on a config change", async () => {
    await seedStore();
    const urls: string[] = [];
    const fetchImpl = (async (url: unknown, init?: { headers?: Record<string, string> }) => {
      urls.push(String(url));
      expect(init?.headers?.["Authorization"]).toBeUndefined(); // local server: keyless
      return new Response(JSON.stringify({ data: [{ id: "gemma4:e4b" }, { id: "qwen3:8b" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const router = createProviderRouter({ choicePath, env: env(), fetchImpl });

    expect(await router.liveModelsFor("ollama")).toEqual(["gemma4:e4b", "qwen3:8b"]);
    expect(await router.liveModelsFor("ollama")).toEqual(["gemma4:e4b", "qwen3:8b"]);
    expect(urls).toEqual(["http://127.0.0.1:11434/v1/models"]); // second call served from cache

    await writeProviderStore(choicePath, {
      version: 2,
      active: "nvidia",
      providers: { ollama: { kind: "ollama", model: "gemma4:e4b", baseUrl: "http://127.0.0.1:11500/v1" } },
    });
    await router.liveModelsFor("ollama");
    expect(urls).toEqual(["http://127.0.0.1:11434/v1/models", "http://127.0.0.1:11500/v1/models"]);
    expect(await router.liveModelsFor("missing")).toBe(null);
  });

  test("liveModelsFor serves an expired successful listing stale while the refresh hangs", async () => {
    const { setSystemTime } = await import("bun:test");
    await seedStore();
    let calls = 0;
    let release: (() => void) | undefined;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) return new Response(JSON.stringify({ data: [{ id: "gemma4:e4b" }] }), { status: 200 });
      return new Promise<Response>((resolve) => {
        release = () => resolve(new Response(JSON.stringify({ data: [{ id: "qwen3:8b" }] }), { status: 200 }));
      });
    }) as unknown as typeof fetch;
    const router = createProviderRouter({ choicePath, env: env(), fetchImpl });
    try {
      expect(await router.liveModelsFor("ollama")).toEqual(["gemma4:e4b"]);
      setSystemTime(new Date(Date.now() + 11 * 60_000)); // past the 10min OK TTL
      // The expired-but-successful listing answers NOW; the hanging refresh runs underneath.
      expect(await router.liveModelsFor("ollama")).toEqual(["gemma4:e4b"]);
      expect(calls).toBe(2);
      release?.();
      await Bun.sleep(1);
      expect(await router.liveModelsFor("ollama")).toEqual(["qwen3:8b"]);
    } finally {
      setSystemTime();
    }
  });

  test("configuredKinds lists the active kind first and appends an unstored plan when signed in", async () => {
    await seedStore();
    await writeFile(join(dir, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "t" } }));
    const router = createProviderRouter({ choicePath, env: env() });
    expect(router.configuredKinds()).toEqual([
      { kind: "nvidia", active: true },
      { kind: "chatgpt-subscription", active: false },
      { kind: "ollama", active: false },
    ]);

    const noStore = createProviderRouter({ choicePath: join(dir, "none.json"), env: env() });
    expect(noStore.configuredKinds()).toEqual([{ kind: "chatgpt-subscription", active: true }]);
  });
});
