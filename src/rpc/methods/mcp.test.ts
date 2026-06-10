import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { createRegistry, defaultTools } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

const roots: string[] = [];

const fakeMcpServer = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
function send(id, result) {
  const body = JSON.stringify({ jsonrpc: "2.0", id, result });
  process.stdout.write("Content-Length: " + Buffer.byteLength(body) + "\\r\\n\\r\\n" + body);
}
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  while (true) {
    const headerEnd = buffer.indexOf("\\r\\n\\r\\n");
    if (headerEnd < 0) return;
    const match = buffer.slice(0, headerEnd).match(/Content-Length: (\\d+)/i);
    if (!match) return;
    const length = Number(match[1]);
    const bodyStart = headerEnd + 4;
    if (buffer.length < bodyStart + length) return;
    const msg = JSON.parse(buffer.slice(bodyStart, bodyStart + length));
    buffer = buffer.slice(bodyStart + length);
    if (msg.method === "initialize") send(msg.id, { serverInfo: { name: "Fake MCP", version: "1.0.0" }, capabilities: { tools: {} } });
    else if (msg.method === "tools/list") send(msg.id, { tools: [{ name: "lookup_ticket", description: "Look up a support ticket." }] });
  }
});
rl.on("line", () => {});
`;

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
    delete process.env["WOTANN_MCP_INSTALL_CONFIG"];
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

  test("mcp.server.probe briefly lists advertised tools without calling them", async () => {
    const c = await ctx();
    const root = c.services.workspaceRoot;
    await writeFile(join(root, "server.js"), fakeMcpServer);
    const res = await dispatch({ id: "m", method: "mcp.server.probe", params: { id: "support", scope: "workspace" } }, c);
    if (!res.ok) throw new Error(res.error.message);
    expect(res.result).toMatchObject({
      probe: {
        serverName: "support",
        toolCount: 1,
        tools: [{ name: "lookup_ticket", description: "Look up a support ticket." }],
        boundary: expect.stringContaining("did not call any MCP tool"),
      },
    });
    expect(JSON.stringify(res.result)).not.toContain("top-secret-token");
    expect(JSON.stringify(res.result)).not.toContain("ghp_secret_value");
  });

  test("mcp.server.probe refuses disabled servers", async () => {
    const c = await ctx();
    const res = await dispatch({ id: "m", method: "mcp.server.probe", params: { id: "browser", scope: "workspace" } }, c);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("invalid_params");
  });

  test("mcp.server.install writes Wotann's user config and makes it discoverable", async () => {
    const c = await ctx();
    const root = c.services.workspaceRoot;
    const installPath = join(root, "user-mcp.json");
    process.env["WOTANN_MCP_INSTALL_CONFIG"] = installPath;
    const installed = await dispatch({
      id: "m",
      method: "mcp.server.install",
      params: { name: "linear", url: "https://mcp.example.test/sse", args: ["--team", "ops"], env: { LINEAR_API_KEY: "lin_secret" } },
    }, c);
    if (!installed.ok) throw new Error(installed.error.message);
    expect(installed.result).toMatchObject({
      server: { id: "user/wotann-install/linear", name: "linear", created: true, disabled: false },
    });
    const raw = JSON.parse(await readFile(installPath, "utf8")) as { mcpServers: Record<string, unknown> };
    expect(raw.mcpServers["linear"]).toMatchObject({
      url: "https://mcp.example.test/sse",
      transport: "http",
      args: ["--team", "ops"],
      env: { LINEAR_API_KEY: "lin_secret" },
    });

    const listed = await dispatch({ id: "m", method: "mcp.servers", params: { scope: "user" } }, c);
    if (!listed.ok) throw new Error(listed.error.message);
    expect(JSON.stringify(listed.result)).not.toContain("lin_secret");
    const servers = (listed.result as { servers: Array<{ id: string; name: string; transport: string; envKeys: string[] }> }).servers;
    expect(servers).toContainEqual(
      expect.objectContaining({ id: "user/wotann-install/linear", name: "linear", transport: "http", envKeys: ["LINEAR_API_KEY"] }),
    );
  });

  test("mcp.server.install tightens permissions on a pre-existing loose config", async () => {
    const c = await ctx();
    const installPath = join(c.services.workspaceRoot, "loose-mcp.json");
    process.env["WOTANN_MCP_INSTALL_CONFIG"] = installPath;
    // Simulate a config that already exists with group/world-readable permissions.
    await writeFile(installPath, JSON.stringify({ mcpServers: {} }), { mode: 0o644 });
    await chmod(installPath, 0o644);
    expect((await stat(installPath)).mode & 0o777).toBe(0o644);

    const installed = await dispatch({
      id: "m",
      method: "mcp.server.install",
      params: { name: "linear", url: "https://mcp.example.test/sse", env: { LINEAR_API_KEY: "lin_secret_value" } },
    }, c);
    if (!installed.ok) throw new Error(installed.error.message);

    // The secret-bearing config must end owner-only, not at the inherited 0644.
    expect((await stat(installPath)).mode & 0o777).toBe(0o600);
    const raw = await readFile(installPath, "utf8");
    expect(raw).toContain("lin_secret_value");
  });

  test("mcp.server.install validates name and transport input", async () => {
    const c = await ctx();
    const res = await dispatch({
      id: "m",
      method: "mcp.server.install",
      params: { name: "bad name", command: "node", url: "https://mcp.example.test" },
    }, c);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("invalid_params");
  });

  test("mcp.server rejects unknown servers", async () => {
    const c = await ctx();
    const res = await dispatch({ id: "m", method: "mcp.server", params: { id: "missing", scope: "workspace" } }, c);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("invalid_params");
  });
});
