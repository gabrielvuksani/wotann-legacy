import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProviderRouter } from "../../providers/router";
import { writeProviderStore } from "../../providers/store";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc providers.awayCredentials", () => {
  let dir: string;
  let choicePath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-away-creds-"));
    choicePath = join(dir, "provider.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(withRouter: boolean): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(dir, "sessions"),
        workspaceRoot: dir,
        ...(withRouter
          ? { providerRouter: createProviderRouter({ choicePath, env: { AGENT_CODEX_AUTH: join(dir, "auth.json") } }) }
          : {}),
      },
      turns: createTurnHub(),
    };
  }

  test("returns only PORTABLE keyed providers: local servers and the plan stay home", async () => {
    await writeFile(join(dir, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "t" } }));
    await writeProviderStore(choicePath, {
      version: 2,
      active: "nvidia",
      providers: {
        nvidia: { kind: "nvidia", apiKey: "nvapi-secret", model: "nvidia/nemotron-3-ultra-550b-a55b" },
        gemini: { kind: "gemini", apiKey: "AIza-secret", model: "gemini-3.5-flash" },
        // A LAN server is unreachable away from home, and the plan's codex tokens need the
        // Mac's refresh machinery - neither belongs on the phone.
        ollama: { kind: "ollama", model: "gemma4:e4b", baseUrl: "http://127.0.0.1:11434/v1" },
      },
    });

    const res = await dispatch({ id: 1, method: "providers.awayCredentials", params: {} }, ctx(true));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const result = res.result as { providers: { kind: string; model: string; apiKey: string; active: boolean }[] };
    expect(result.providers.map((p) => p.kind).sort()).toEqual(["gemini", "nvidia"]);
    const nvidia = result.providers.find((p) => p.kind === "nvidia");
    expect(nvidia).toMatchObject({ apiKey: "nvapi-secret", model: "nvidia/nemotron-3-ultra-550b-a55b", active: true });
    expect(result.providers.find((p) => p.kind === "gemini")).toMatchObject({ active: false });
  });

  test("an unrouted daemon returns an honestly empty list", async () => {
    const res = await dispatch({ id: 2, method: "providers.awayCredentials", params: {} }, ctx(false));
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toEqual({ providers: [] });
  });
});
