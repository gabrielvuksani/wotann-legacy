import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { createRegistry, defaultTools } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

const roots: string[] = [];

async function ctx(): Promise<RpcContext> {
  const root = await mkdtemp(join(tmpdir(), "wotann-rpc-mcp-"));
  roots.push(root);
  await writeFile(
    join(root, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        support: {
          command: "node",
          args: ["server.js", "--token", "ghp_secret_value"],
          env: { SUPPORT_TOKEN: "top-secret-token" },
        },
        browser: {
          url: "http://127.0.0.1:3333/sse",
          transport: "sse",
          disabled: true,
        },
      },
    }),
  );
  return {
    services: {
      provider: scriptedProvider([]),
      registry: createRegistry(defaultTools()),
      sessionsDir: join(root, "sessions"),
      workspaceRoot: root,
    },
    turns: createTurnHub(),
  };
}

describe("rpc/mcp review methods", () => {
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  test("mcp.servers lists redacted configured servers without starting them", async () => {
    const c = await ctx();
    const res = await dispatch({ id: "m", method: "mcp.servers", params: { scope: "workspace" } }, c);
    if (!res.ok) throw new Error(res.error.message);
    const servers = (res.result as { servers: Array<{ id: string; args: string[]; envKeys: string[]; transport: string; disabled: boolean; riskLevel: string; riskReasons: string[] }> }).servers;
    expect(servers).toHaveLength(2);
    expect(servers).toContainEqual(expect.objectContaining({
      id: "support",
      args: ["server.js", "--token", "<redacted>"],
      envKeys: ["SUPPORT_TOKEN"],
      transport: "stdio",
      disabled: false,
      riskLevel: "high",
    }));
    expect(servers.find((server) => server.id === "support")?.riskReasons).toContain("Uses secret environment");
    expect(JSON.stringify(res.result)).not.toContain("top-secret-token");
    expect(JSON.stringify(res.result)).not.toContain("ghp_secret_value");
  });

  test("mcp.server reads one redacted config document", async () => {
    const c = await ctx();
    const res = await dispatch({ id: "m", method: "mcp.server", params: { id: "support", scope: "workspace" } }, c);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.result).toMatchObject({
      server: {
        id: "support",
        command: "node",
        riskLevel: "high",
        riskReasons: expect.arrayContaining(["Uses secret environment"]),
        redactedConfig: {
          args: ["server.js", "--token", "<redacted>"],
          env: { SUPPORT_TOKEN: "<redacted>" },
        },
      },
    });
    expect(JSON.stringify(res.result)).not.toContain("top-secret-token");
    expect(JSON.stringify(res.result)).not.toContain("ghp_secret_value");
  });

  test("mcp.server rejects unknown servers", async () => {
    const c = await ctx();
    const res = await dispatch({ id: "m", method: "mcp.server", params: { id: "missing", scope: "workspace" } }, c);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("invalid_params");
  });
});
