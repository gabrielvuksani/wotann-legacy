import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveProvider } from "../config/config";
import { clearProviderChoice, readProviderChoiceSync, writeProviderChoice } from "./choice";

describe("providers/choice", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-provider-choice-"));
    path = join(dir, "provider.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("round-trips a choice owner-only; missing and corrupt read as no choice", async () => {
    expect(readProviderChoiceSync(path)).toBeNull();

    await writeProviderChoice(path, { kind: "anthropic", apiKey: "sk-ant-x", model: "claude-sonnet-4-6" });
    expect(readProviderChoiceSync(path)).toEqual({ kind: "anthropic", apiKey: "sk-ant-x", model: "claude-sonnet-4-6" });
    expect(((await stat(path)).mode & 0o777)).toBe(0o600);

    await writeFile(path, "{nope", "utf8");
    expect(readProviderChoiceSync(path)).toBeNull();

    await clearProviderChoice(path);
    expect(readProviderChoiceSync(path)).toBeNull();
    await clearProviderChoice(path); // clearing twice is fine
  });

  test("an explicit choice beats the env chain; kind plan falls through", async () => {
    const env = { OPENAI_API_KEY: "sk-openai", AGENT_CODEX_AUTH: join(dir, "no-auth.json") };

    await writeProviderChoice(path, { kind: "gemini", apiKey: "g-key", model: "gemini-3.5-flash" });
    expect(resolveProvider(env, path)).toEqual({ kind: "gemini", apiKey: "g-key", model: "gemini-3.5-flash" });

    await writeProviderChoice(path, { kind: "plan" });
    expect(resolveProvider(env, path)).toMatchObject({ kind: "openai-compatible", apiKey: "sk-openai" });

    await clearProviderChoice(path);
    // The env path serves the same default as the subscription and RPC paths (no gpt-4o-mini relic).
    expect(resolveProvider(env, path)).toMatchObject({ kind: "openai-compatible", model: "gpt-5.5" });
  });

  test("the env chain resolves each key in order, ending at NVIDIA", () => {
    const base = { AGENT_CODEX_AUTH: join(dir, "no-auth.json") };
    expect(resolveProvider({ ...base, ANTHROPIC_API_KEY: "a", GEMINI_API_KEY: "g", NVIDIA_API_KEY: "n" }, path))
      .toMatchObject({ kind: "anthropic", apiKey: "a" });
    expect(resolveProvider({ ...base, GEMINI_API_KEY: "g", NVIDIA_API_KEY: "n" }, path))
      .toMatchObject({ kind: "gemini", apiKey: "g" });
    expect(resolveProvider({ ...base, NVIDIA_API_KEY: "nvapi-x" }, path)).toEqual({
      kind: "nvidia",
      apiKey: "nvapi-x",
      model: "nvidia/nemotron-3-ultra-550b-a55b",
    });
    expect(resolveProvider(base, path)).toBeNull();
  });

  test("a persisted nvidia choice round-trips and resolves", async () => {
    await writeProviderChoice(path, { kind: "nvidia", apiKey: "nvapi-y", model: "moonshotai/kimi-k2.5" });
    expect(resolveProvider({ AGENT_CODEX_AUTH: join(dir, "no-auth.json") }, path)).toEqual({
      kind: "nvidia",
      apiKey: "nvapi-y",
      model: "moonshotai/kimi-k2.5",
    });
  });
});
