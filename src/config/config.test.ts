import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadConfig } from "./config";

describe("config/loadConfig provider resolution (subscription-first)", () => {
  let dir: string;
  let codexAuth: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-cfg-"));
    codexAuth = join(dir, "auth.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeCodex(authMode: string): Promise<void> {
    await writeFile(
      codexAuth,
      JSON.stringify({
        auth_mode: authMode,
        tokens: { access_token: "tok", account_id: "acct", refresh_token: "r" },
      }),
    );
  }

  test("prefers the ChatGPT subscription when a Codex login is present, even with an API key", async () => {
    await writeCodex("chatgpt");
    expect(loadConfig({ AGENT_CODEX_AUTH: codexAuth, OPENAI_API_KEY: "sk-x" }, "/tmp").provider).toEqual({
      kind: "chatgpt-subscription",
      model: "gpt-5.5",
      authPath: codexAuth,
    });
  });

  test("AGENT_MODEL overrides the subscription model", async () => {
    await writeCodex("chatgpt");
    expect(loadConfig({ AGENT_CODEX_AUTH: codexAuth, AGENT_MODEL: "gpt-5.4" }, "/tmp").provider).toMatchObject({
      kind: "chatgpt-subscription",
      model: "gpt-5.4",
    });
  });

  test("falls back to the API key when Codex is in api-key mode", async () => {
    await writeCodex("apikey");
    expect(loadConfig({ AGENT_CODEX_AUTH: codexAuth, OPENAI_API_KEY: "sk-x" }, "/tmp").provider).toMatchObject({
      kind: "openai-compatible",
      apiKey: "sk-x",
    });
  });

  test("returns null when neither a subscription nor a key is available", async () => {
    expect(loadConfig({ AGENT_CODEX_AUTH: join(dir, "missing.json") }, "/tmp").provider).toBeNull();
  });

  test("AGENT_MAX_MODEL_CALLS sets the (otherwise unset) model-call backstop", () => {
    expect(loadConfig({ AGENT_CODEX_AUTH: "/nope", AGENT_MAX_MODEL_CALLS: "250" }, "/tmp").maxModelCalls).toBe(250);
    expect(loadConfig({ AGENT_CODEX_AUTH: "/nope" }, "/tmp").maxModelCalls).toBeUndefined();
  });

  test("autonomy is off by default with a local state path and bounded journal defaults", () => {
    const cfg = loadConfig({ AGENT_CODEX_AUTH: "/nope" }, "/workspace");

    expect(cfg.autonomyEnabled).toBe(false);
    expect(cfg.autonomyMode).toBe("off");
    expect(cfg.selfImproveEnabled).toBe(false);
    expect(cfg.autonomyPath).toBe("/workspace/.agent/autonomy.json");
    expect(cfg.wakeBeaconPidPath).toBe("/workspace/.agent/wake-beacon.pid");
    expect(cfg.bridgeBinPath).toBeUndefined();
    expect(cfg.bridgeKeyPath).toBe("/workspace/.agent/bridge.key");
    expect(cfg.bridgeDevicesPath).toBe("/workspace/.agent/bridge.devices.json");
    expect(cfg.bridgePairingCodePath).toBe("/workspace/.agent/bridge.pairing-code");
    expect(cfg.bridgeNodePath).toBe("/workspace/.agent/bridge.node");
    expect(cfg.memoryPrivacyPath).toBe("/workspace/.agent/memory-privacy.json");
    expect(cfg.credentialsPath).toBe("/workspace/.agent/credentials.json");
    expect(cfg.journalHourLocal).toBe(6);
    expect(cfg.nightBudget).toBe(40);
    expect(cfg.autopilotDailyLimit).toBe(6);
  });

  test("autonomy can be enabled for prepare-only journal work with bounded settings", () => {
    const cfg = loadConfig({
      AGENT_CODEX_AUTH: "/nope",
      AGENT_AUTONOMY: "JOURNAL",
      AGENT_JOURNAL_HOUR: "30",
      AGENT_NIGHT_BUDGET: "0",
    }, "/workspace");

    expect(cfg.autonomyEnabled).toBe(true);
    expect(cfg.autonomyMode).toBe("journal");
    expect(cfg.selfImproveEnabled).toBe(false);
    expect(cfg.journalHourLocal).toBe(23);
    expect(cfg.nightBudget).toBe(1);
  });

  test("AGENT_AUTONOMY=on enables local self-improvement too", () => {
    const cfg = loadConfig({ AGENT_CODEX_AUTH: "/nope", AGENT_AUTONOMY: "on" }, "/workspace");

    expect(cfg.autonomyEnabled).toBe(true);
    expect(cfg.autonomyMode).toBe("on");
    expect(cfg.selfImproveEnabled).toBe(true);
  });

  test("AGENT_AUTONOMY=autopilot enables proactive mode with a bounded daily limit", () => {
    const cfg = loadConfig({
      AGENT_CODEX_AUTH: "/nope",
      AGENT_AUTONOMY: "autopilot",
      AGENT_AUTOPILOT_DAILY_LIMIT: "99",
    }, "/workspace");

    expect(cfg.autonomyEnabled).toBe(true);
    expect(cfg.autonomyMode).toBe("autopilot");
    expect(cfg.selfImproveEnabled).toBe(true);
    expect(cfg.autopilotDailyLimit).toBe(50);
  });
});
