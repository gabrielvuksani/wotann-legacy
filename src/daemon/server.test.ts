import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startDaemon } from "./server";
import type { RunningDaemon } from "./server";
import { scriptedProvider } from "../providers/scripted";
import { defaultRegistry } from "../tools/index";

describe("daemon/server", () => {
  let dir: string;
  let ws: string;
  let daemon: RunningDaemon;
  const token = "f".repeat(64);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-d-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-dws-"));
    daemon = startDaemon({
      services: {
        provider: scriptedProvider([{ content: "hi", toolCalls: [] }]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: ws,
      },
      token,
      port: 0,
      allowedOrigins: ["http://localhost:5173"],
    });
  });

  afterEach(async () => {
    daemon.stop();
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(daemon.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  test("binds to loopback", () => {
    expect(daemon.hostname).toBe("127.0.0.1");
    expect(daemon.port).toBeGreaterThan(0);
  });

  test("serves health with a valid token", async () => {
    const res = await post({ id: 1, method: "health", params: {} }, { authorization: `Bearer ${token}` });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      result: { status: string; engineProtocol: number; rpcMethods: readonly string[]; toolNames: readonly string[] };
    };
    expect(body.ok).toBe(true);
    expect(body.result.status).toBe("ok");
    expect(body.result.engineProtocol).toBeGreaterThanOrEqual(2);
    expect(body.result.rpcMethods).toContain("journal.latest");
    expect(body.result.rpcMethods).toContain("improvements.latest");
    expect(body.result.toolNames).toContain("files_read");
  });

  test("rejects a request with no token (401)", async () => {
    const res = await post({ id: 1, method: "health", params: {} });
    expect(res.status).toBe(401);
  });

  test("rejects a wrong token (401)", async () => {
    const res = await post({ id: 1, method: "health", params: {} }, { authorization: "Bearer nope" });
    expect(res.status).toBe(401);
  });

  test("rejects a disallowed Origin (403)", async () => {
    const res = await post(
      { id: 1, method: "health", params: {} },
      { authorization: `Bearer ${token}`, origin: "https://evil.com" },
    );
    expect(res.status).toBe(403);
  });

  test("404s anything but POST /rpc", async () => {
    const base = daemon.url.replace(/\/rpc$/, "/");
    const res = await fetch(base, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(404);
  });
});
