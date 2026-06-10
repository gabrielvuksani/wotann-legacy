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
    expect(resolveProvider(env, path)).toMatchObject({ kind: "openai-compatible" });
  });
});
