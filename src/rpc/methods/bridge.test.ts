import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBridgeManager } from "../../bridge/manager";
import { scriptedProvider } from "../../providers/scripted";
import { createRegistry } from "../../tools/registry";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc/bridge", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-bridge-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(bridge?: ReturnType<typeof createBridgeManager>): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: createRegistry([]),
        sessionsDir: join(dir, "sessions"),
        workspaceRoot: dir,
        ...(bridge !== undefined ? { bridge } : {}),
      },
      turns: createTurnHub(),
    };
  }

  function config(binPath?: string) {
    return {
      ...(binPath !== undefined ? { binPath } : {}),
      baseUrl: "http://127.0.0.1:7777",
      tokenPath: join(dir, "token"),
      keyPath: join(dir, "bridge.key"),
      devicesPath: join(dir, "bridge.devices.json"),
      pairingCodePath: join(dir, "bridge.pairing-code"),
      nodePath: join(dir, "bridge.node"),
    };
  }

  async function fakeBridge(text = "rpc-node-id"): Promise<string> {
    const path = join(dir, "fake-bridge.sh");
    await writeFile(path, `#!/bin/sh\necho ${text}\nsleep 20\n`, "utf8");
    await chmod(path, 0o700);
    await writeFile(join(dir, "token"), "token\n", "utf8");
    return path;
  }

  async function status(c: RpcContext) {
    const res = await dispatch({ id: "bridge", method: "bridge.status", params: {} }, c);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    return res.result as {
      configured: boolean;
      running: boolean;
      nodeId: string | null;
      pairingCode: string | null;
      unavailable: string | null;
    };
  }

  test("reports cleanly when the daemon has no bridge manager", async () => {
    expect(await status(ctx())).toMatchObject({
      configured: false,
      running: false,
      nodeId: null,
      unavailable: "The phone bridge is not configured for this daemon.",
    });
  });

  test("reports an unconfigured bridge manager without throwing", async () => {
    const bridge = createBridgeManager(config());
    await bridge.start();

    expect(await status(ctx(bridge))).toMatchObject({
      configured: false,
      running: false,
      nodeId: null,
      unavailable: "The phone bridge is not configured for this daemon.",
    });
  });

  test("reports and restarts a daemon-owned bridge", async () => {
    const bridge = createBridgeManager(config(await fakeBridge()));
    await bridge.start();
    const c = ctx(bridge);

    // Up to 2s: the fake bridge's stdout handshake can lag well past 300ms when the whole suite
    // runs in parallel, and a short window made this test flake under load.
    let current = await status(c);
    for (let i = 0; current.nodeId === null && i < 200; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      current = await status(c);
    }
    const pairingCode = current.pairingCode;
    expect(typeof pairingCode).toBe("string");
    expect(current).toMatchObject({
      configured: true,
      running: true,
      nodeId: "rpc-node-id",
      pairingCode: expect.any(String),
    });

    const restart = await dispatch({ id: "restart", method: "bridge.restart", params: {} }, c);
    expect(restart.ok).toBe(true);
    const restarted = await status(c);
    expect(restarted.configured).toBe(true);
    expect(restarted.pairingCode).toBe(pairingCode);

    bridge.stop();
  });
});
