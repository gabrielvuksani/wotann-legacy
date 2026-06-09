import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBridgeManager } from "./manager";

describe("bridge manager", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-bridge-manager-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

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

  async function fakeBridge(text = "fake-node-id"): Promise<string> {
    const path = join(dir, "fake-bridge.sh");
    await writeFile(path, `#!/bin/sh\necho ${text}\nsleep 20\n`, "utf8");
    await chmod(path, 0o700);
    await writeFile(join(dir, "token"), "token\n", "utf8");
    return path;
  }

  async function waitForText(path: string): Promise<string> {
    let lastError: unknown;
    for (let i = 0; i < 30; i += 1) {
      try {
        return await readFile(path, "utf8");
      } catch (err) {
        lastError = err;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`timed out waiting for ${path}`);
  }

  async function waitForNodeStatus(manager: ReturnType<typeof createBridgeManager>) {
    let status = manager.status();
    for (let i = 0; status.nodeId === null && i < 100; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = manager.status();
    }
    return status;
  }

  test("reports unavailable when no bridge binary is configured", async () => {
    const manager = createBridgeManager(config());
    await manager.start();

    expect(manager.status()).toMatchObject({
      configured: false,
      running: false,
      nodeId: null,
      unavailable: "The phone bridge is not configured for this daemon.",
    });
  });

  test("starts a configured bridge, captures the node id, and writes owner-only pairing files", async () => {
    const manager = createBridgeManager(config(await fakeBridge()));
    await manager.start();

    try {
      expect(await waitForNodeStatus(manager)).toMatchObject({
        configured: true,
        running: true,
        nodeId: "fake-node-id",
        pairingCode: expect.any(String),
      });
      expect(await waitForText(join(dir, "bridge.node"))).toContain("fake-node-id");
      expect((await readFile(join(dir, "bridge.pairing-code"), "utf8")).trim()).toHaveLength(8);
      expect((await stat(join(dir, "bridge.pairing-code"))).mode & 0o777).toBe(0o600);
    } finally {
      manager.stop();
    }
    expect(manager.status().running).toBe(false);
  });
});
