import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { readEvents } from "../../sessions/store";
import { modelOfSession } from "../../providers/selection";
import { writeProviderStore } from "../../providers/store";
import type { ProviderRouter } from "../../providers/router";
import type { Json } from "../../shared/json";

describe("rpc/model methods", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-model-rpc-"));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  function ctx(extra: Partial<RpcContext["services"]> = {}): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(home, "sessions"),
        workspaceRoot: home,
        ...extra,
      },
      turns: createTurnHub(),
    };
  }

  // A configured-but-not-active provider, the way the daemon's router would resolve it.
  const fakeRouter: ProviderRouter = {
    configFor: (kind) => (kind === "ollama" ? { kind: "ollama", model: "gemma4:e4b" } : null),
    providerFor: () => null,
    liveModelsFor: async (kind) => (kind === "ollama" ? ["gemma4:e4b", "qwen3:8b"] : null),
    configuredKinds: () => [
      { kind: "nvidia", active: true },
      { kind: "ollama", active: false },
    ],
  };

  async function call(c: RpcContext, method: string, params: Record<string, Json>): Promise<unknown> {
    const res = await dispatch({ id: "x", method, params }, c);
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.result;
  }

  async function expectFail(c: RpcContext, method: string, params: Record<string, Json>): Promise<string> {
    const res = await dispatch({ id: "x", method, params }, c);
    if (res.ok) throw new Error(`${method} unexpectedly succeeded`);
    return res.error.code;
  }

  test("models.list returns the catalog with a default id that is in the list", async () => {
    const c = ctx();
    const r = (await call(c, "models.list", {})) as {
      models: { id: string; supportsImages: boolean | null }[];
      defaultModel: string;
    };
    expect(r.models.length).toBeGreaterThan(0);
    expect(r.defaultModel).toBe("gpt-5.5");
    expect(r.models.some((m) => m.id === r.defaultModel)).toBe(true);
    expect(r.models.find((m) => m.id === "gpt-5.5")?.supportsImages).toBeNull();
  });

  test("models.list serves the curated catalog within its deadline when a listing hangs", async () => {
    // A sleeping local server hangs its /models fetch until the 5s abort; the menu must not
    // wait for it. The hanging promise here never resolves - only the deadline answers.
    const hangingRouter: ProviderRouter = {
      ...fakeRouter,
      liveModelsFor: () => new Promise<readonly string[] | null>(() => {}),
    };
    const c = ctx({
      providerInfo: { kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" },
      providerRouter: hangingRouter,
    });
    const started = Date.now();
    const r = (await call(c, "models.list", { provider: "ollama" })) as { models: { id: string }[] };
    expect(Date.now() - started).toBeLessThan(4_000); // far below the 5s fetch abort
    // Ollama has no curated fallback (invented local ids would be dishonest), so the menu is
    // honestly empty now and goes live on a later ask once the background fetch lands.
    expect(r.models).toEqual([]);
  });

  test("session.model writes a model_set the driver projection can read back", async () => {
    const c = ctx();
    const res = (await call(c, "session.model", {
      sessionId: "s1",
      model: "gpt-5.5-codex",
      effort: "high",
    })) as { ok: boolean };
    expect(res.ok).toBe(true);
    const events = await readEvents(join(home, "sessions"), "s1");
    expect(modelOfSession(events)).toEqual({ model: "gpt-5.5-codex", effort: "high" });
  });

  test("session.model without an effort sets just the model", async () => {
    const c = ctx();
    await call(c, "session.model", { sessionId: "s2", model: "gpt-5.5" });
    expect(modelOfSession(await readEvents(join(home, "sessions"), "s2"))).toEqual({ model: "gpt-5.5" });
  });

  test("session.model rejects an empty model and an unknown effort (invalid_params)", async () => {
    const c = ctx();
    expect(await expectFail(c, "session.model", { sessionId: "s3", model: "" })).toBe("invalid_params");
    expect(await expectFail(c, "session.model", { sessionId: "s3", model: "gpt-5.5", effort: "turbo" })).toBe(
      "invalid_params",
    );
  });

  test("session.model with a configured provider pins it for the projection", async () => {
    const choicePath = join(home, "provider.json");
    await writeProviderStore(choicePath, {
      version: 2,
      active: "nvidia",
      providers: {
        nvidia: { kind: "nvidia", apiKey: "k", model: "nvidia/nemotron-3-ultra-550b-a55b" },
        ollama: { kind: "ollama", model: "gemma4:e4b" },
      },
    });
    const c = ctx({ providerChoicePath: choicePath });
    await call(c, "session.model", { sessionId: "s4", model: "gemma4:e4b", provider: "ollama" });
    expect(modelOfSession(await readEvents(join(home, "sessions"), "s4"))).toEqual({
      model: "gemma4:e4b",
      provider: "ollama",
    });
  });

  test("session.model refuses to pin a provider that isn't set up", async () => {
    const code = await expectFail(ctx(), "session.model", { sessionId: "s5", model: "m", provider: "ollama" });
    expect(code).toBe("invalid_params");
  });

  test("session.model always allows pinning the plan (it fails honestly at turn time when signed out)", async () => {
    const r = (await call(ctx(), "session.model", {
      sessionId: "s6",
      model: "gpt-5.5",
      provider: "chatgpt-subscription",
    })) as { provider: string | null };
    expect(r.provider).toBe("chatgpt-subscription");
  });

  test("models.list {provider} serves a configured non-active provider's live menu", async () => {
    const c = ctx({ providerRouter: fakeRouter, providerInfo: { kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" } });
    const r = (await call(c, "models.list", { provider: "ollama" })) as { models: { id: string }[]; defaultModel: string };
    expect(r.models.map((m) => m.id)).toEqual(["gemma4:e4b", "qwen3:8b"]);
    expect(r.defaultModel).toBe("gemma4:e4b");
  });

  test("models.list {provider} for an unconfigured kind is honestly empty", async () => {
    const c = ctx({ providerRouter: fakeRouter, providerInfo: { kind: "nvidia", model: "x" } });
    const r = (await call(c, "models.list", { provider: "gemini" })) as { models: unknown[]; defaultModel: string };
    expect(r.models).toEqual([]);
    expect(r.defaultModel).toBe("");
  });

  test("models.list {all} groups every configured provider, active first", async () => {
    const c = ctx({ providerRouter: fakeRouter, providerInfo: { kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" } });
    const r = (await call(c, "models.list", { all: true })) as {
      models: { id: string; supportsImages: boolean | null }[];
      defaultModel: string;
      groups: {
        kind: string;
        label: string;
        active: boolean;
        models: { id: string; supportsImages: boolean | null }[];
        defaultModel: string;
      }[];
    };
    expect(r.groups.map((g) => g.kind)).toEqual(["nvidia", "ollama"]);
    expect(r.groups[0]).toMatchObject({ label: "NVIDIA", active: true, defaultModel: "nvidia/nemotron-3-ultra-550b-a55b" });
    expect(r.groups[0]?.models.find((m) => m.id === "nvidia/nemotron-3-ultra-550b-a55b")?.supportsImages).toBe(false);
    expect(r.groups[1]).toMatchObject({ label: "Ollama", active: false, defaultModel: "gemma4:e4b" });
    expect(r.groups[1]?.models.map((m) => m.id)).toEqual(["gemma4:e4b", "qwen3:8b"]);
    expect(r.models).toEqual(r.groups[0]?.models ?? []);
    expect(r.defaultModel).toBe("nvidia/nemotron-3-ultra-550b-a55b");
  });
});
