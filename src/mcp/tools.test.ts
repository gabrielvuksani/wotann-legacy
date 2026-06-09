import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { discoverMcpServers, readMcpServer } from "./discovery";
import { mcpServerRead, mcpServersList, mcpTools } from "./tools";

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wotann-mcp-"));
  roots.push(dir);
  return dir;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("MCP config discovery tools", () => {
  test("discovers workspace MCP servers and redacts env values", async () => {
    const root = await tempRoot();
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          filesystem: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem", root],
            env: { API_TOKEN: "sk-test-secret" },
          },
        },
      }),
    );

    const servers = await discoverMcpServers(root, { scope: "workspace" });
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      id: "filesystem",
      name: "filesystem",
      source: "workspace",
      path: ".mcp.json",
      transport: "stdio",
      command: "npx",
      envKeys: ["API_TOKEN"],
    });

    const server = await readMcpServer(root, "filesystem", { scope: "workspace" });
    expect(server?.redactedConfig).toMatchObject({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", root],
      env: { API_TOKEN: "<redacted>" },
    });
    expect(JSON.stringify(server?.redactedConfig)).not.toContain("sk-test-secret");
  });

  test("discovers user Codex-style TOML MCP servers and redacts secret args", async () => {
    const root = await tempRoot();
    const userRoot = await tempRoot();
    await mkdir(join(userRoot, ".codex"), { recursive: true });
    const path = join(userRoot, ".codex", "config.toml");
    await writeFile(
      path,
      [
        "[mcp_servers.github]",
        "command = \"docker\"",
        "args = [",
        "  \"run\",",
        "  \"--token\",",
        "  \"ghp_user_secret\",",
        "  \"server\",",
        "]",
        "env = { GITHUB_TOKEN = \"ghp_other_secret\" }",
        "",
        "[shell_environment_policy]",
        "inherit = \"core\"",
      ].join("\n"),
    );

    const opts = {
      scope: "user" as const,
      userConfigs: [{ path, label: "codex", displayPath: "~/.codex/config.toml", format: "toml" as const }],
    };
    const servers = await discoverMcpServers(root, opts);
    expect(servers).toContainEqual(expect.objectContaining({
      id: "user/codex/github",
      name: "github",
      args: ["run", "--token", "<redacted>", "server"],
      envKeys: ["GITHUB_TOKEN"],
      sourceLabel: "codex",
    }));

    const server = await readMcpServer(root, "user/codex/github", opts);
    expect(server?.redactedConfig).toMatchObject({
      command: "docker",
      args: ["run", "--token", "<redacted>", "server"],
      env: { GITHUB_TOKEN: "<redacted>" },
    });
    expect(JSON.stringify(server?.redactedConfig)).not.toContain("ghp_user_secret");
    expect(JSON.stringify(server?.redactedConfig)).not.toContain("ghp_other_secret");
  });

  test("safe tools list and read configured MCP server context", async () => {
    const root = await tempRoot();
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({ mcpServers: { browser: { url: "http://127.0.0.1:3333/sse", transport: "sse" } } }),
    );

    expect(mcpTools().map((tool) => tool.name)).toEqual(["mcp_servers_list", "mcp_server_read"]);
    const listed = await mcpServersList.invoke({ query: "browser", scope: "workspace" }, { root });
    expect(listed.ok).toBe(true);
    expect(listed.content).toContain("browser");
    expect(listed.content).toContain("Transport: http");
    expect(listed.content).toContain("Env: none declared");
    const read = await mcpServerRead.invoke({ id: "browser", scope: "workspace" }, { root });
    expect(read.ok).toBe(true);
    expect(read.content).toContain("configuration review only");
    expect(read.content).toContain("has not started this MCP server");
  });
});
