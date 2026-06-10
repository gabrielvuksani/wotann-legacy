import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { scriptedProvider } from "../providers/scripted";
import { MODEL_SET } from "../providers/selection";
import type { ProviderRouter } from "../providers/router";
import type { ModelProvider } from "../providers/types";
import { defaultRegistry } from "../tools/index";
import { appendEvent } from "../sessions/store";

// A conversation can pin its own provider (session.model {provider}); the driver must route the
// WHOLE turn through it and never silently fall back - a chat set to a local model quietly running
// on a cloud provider would be a privacy break, not a convenience.
describe("runtime/driver provider routing", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-route-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-route-ws-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, extra: Partial<RuntimeServices> = {}): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
      ...extra,
    };
  }

  test("a conversation's provider pin routes the turn through that provider, not the active one", async () => {
    const active = scriptedProvider([{ content: "from the ACTIVE provider", toolCalls: [] }]);
    const pinned = scriptedProvider([{ content: "from the PINNED provider", toolCalls: [] }]);
    const router: ProviderRouter = {
      configFor: () => null,
      providerFor: (kind) =>
        kind === "ollama"
          ? { provider: pinned, info: { kind: "ollama", model: "gemma4:e4b" }, config: { kind: "ollama", model: "gemma4:e4b" } }
          : null,
      liveModelsFor: async () => null,
      configuredKinds: () => [],
    };
    await appendEvent(dir, "turnPin", { kind: MODEL_SET, data: { model: "gemma4:e4b", provider: "ollama" } });
    const result = await runTurn(
      services(active, { providerRouter: router, providerInfo: { kind: "nvidia", model: "n" } }),
      "turnPin",
      "hello",
    );
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("from the PINNED provider");
    expect(active.calls.length).toBe(0); // the active provider was never consulted
  });

  test("a pin to a since-removed provider fails honestly instead of silently falling back", async () => {
    const active = scriptedProvider([{ content: "must never be used", toolCalls: [] }]);
    const router: ProviderRouter = {
      configFor: () => null,
      providerFor: () => null, // the pinned provider was forgotten in Settings
      liveModelsFor: async () => null,
      configuredKinds: () => [],
    };
    await appendEvent(dir, "turnDeadPin", { kind: MODEL_SET, data: { model: "gemma4:e4b", provider: "ollama" } });
    const result = await runTurn(
      services(active, { providerRouter: router, providerInfo: { kind: "nvidia", model: "n" } }),
      "turnDeadPin",
      "hello",
    );
    expect(result.ok).toBe(false);
    expect(result.reply).toContain("Ollama");
    expect(result.reply).toContain("isn't set up anymore");
    expect(active.calls.length).toBe(0); // and the cloud provider saw nothing
  });

  test("a pin naming the active provider's own kind uses the live active provider", async () => {
    const active = scriptedProvider([{ content: "active serves its own pin", toolCalls: [] }]);
    const router: ProviderRouter = {
      configFor: () => null,
      providerFor: () => null, // env-configured active providers have no store entry to route to
      liveModelsFor: async () => null,
      configuredKinds: () => [],
    };
    await appendEvent(dir, "turnSelfPin", { kind: MODEL_SET, data: { model: "n-model", provider: "nvidia" } });
    const result = await runTurn(
      services(active, { providerRouter: router, providerInfo: { kind: "nvidia", model: "n-model" } }),
      "turnSelfPin",
      "hello",
    );
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("active serves its own pin");
  });
});
