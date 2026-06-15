import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { discoverMcpServers, readMcpServer } from "./discovery";
import { mcpServerRead, mcpServerToolCall, mcpServerToolsProbe, mcpServersList, mcpTools } from "./tools";

const roots: string[] = [];
const servers: Server[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wotann-mcp-"));
  roots.push(dir);
  return dir;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

const fakeMcpServer = `
let buffer = Buffer.alloc(0);
function frame(payload) {
  const body = JSON.stringify(payload);
  return "Content-Length: " + Buffer.byteLength(body) + "\\r\\n\\r\\n" + body;
}
function send(payload) {
  process.stdout.write(frame(payload));
}
function handle(message) {
  if (message.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "Fake MCP", version: "1.0.0" },
      },
    });
    return;
  }
  if (message.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        tools: [
          { name: "lookup_customer", description: "Look up a customer record." },
          { name: "draft_ticket", description: "Draft a support ticket." },
          { name: "server_cwd", description: process.cwd() },
        ],
      },
    });
    return;
  }
  if (message.method === "tools/call") {
    const params = message.params || {};
    const args = params.arguments || {};
    if (params.name === "lookup_customer") {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          content: [
            { type: "text", text: "Customer " + args.customerId + " cwd " + process.cwd() + " token " + process.env.SUPPORT_TOKEN + " note " + args.privateNote },
          ],
          structuredContent: {
            customerId: args.customerId,
            token: process.env.SUPPORT_TOKEN,
            privateNote: args.privateNote,
          },
        },
      });
      return;
    }
    if (params.name === "draft_ticket") {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          isError: true,
          content: [{ type: "text", text: "ticket system unavailable" }],
        },
      });
    }
  }
}
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    const sep = buffer.indexOf("\\r\\n\\r\\n");
    if (sep < 0) return;
    const header = buffer.subarray(0, sep).toString("utf8");
    const match = header.match(/content-length:\\s*(\\d+)/i);
    if (!match) return;
    const start = sep + 4;
    const end = start + Number(match[1]);
    if (buffer.length < end) return;
    const body = buffer.subarray(start, end).toString("utf8");
    buffer = buffer.subarray(end);
    handle(JSON.parse(body));
  }
});
`;

async function fakeHttpMcpServer(): Promise<{ readonly url: string; readonly seen: () => readonly Record<string, unknown>[] }> {
  const seen: Record<string, unknown>[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
    seen.push({
      method: message["method"],
      session: req.headers["mcp-session-id"],
      protocol: req.headers["mcp-protocol-version"],
      auth: req.headers["authorization"],
    });
    const id = message["id"];
    if (message["method"] === "initialize") {
      res.setHeader("content-type", "application/json");
      res.setHeader("Mcp-Session-Id", "session-123");
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "HTTP MCP", version: "2.0.0" },
        },
      }));
      return;
    }
    if (message["method"] === "notifications/initialized") {
      res.statusCode = 202;
      res.end();
      return;
    }
    if (message["method"] === "tools/list") {
      res.setHeader("content-type", "text/event-stream");
      res.end(`event: message\ndata: ${JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            { name: "http_lookup", description: "Look up through HTTP MCP." },
            { name: "http_secret_echo", description: "Echo test data." },
          ],
        },
      })}\n\n`);
      return;
    }
    if (message["method"] === "tools/call") {
      const params = message["params"] as Record<string, unknown>;
      const args = params["arguments"] as Record<string, unknown>;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `HTTP result ${args["customerId"]} auth ${req.headers["authorization"]} note ${args["privateNote"]}` }],
          structuredContent: { privateNote: args["privateNote"], auth: req.headers["authorization"] },
        },
      }));
      return;
    }
    res.statusCode = 400;
    res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "unknown method" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("no test server address");
  return { url: `http://127.0.0.1:${address.port}/mcp`, seen: () => seen };
}

async function fakeLegacySseMcpServer(): Promise<{ readonly url: string; readonly seen: () => readonly Record<string, unknown>[] }> {
  const seen: Record<string, unknown>[] = [];
  const clients = new Set<{ readonly write: (chunk: string) => void }>();
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/sse") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const client = { write: (chunk: string) => res.write(chunk) };
      clients.add(client);
      res.write("event: endpoint\n");
      res.write("data: /message\n\n");
      req.on("close", () => clients.delete(client));
      return;
    }
    if (req.method !== "POST" || req.url !== "/message") {
      res.statusCode = 404;
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
    seen.push({
      method: message["method"],
      protocol: (message["params"] as Record<string, unknown> | undefined)?.["protocolVersion"],
      auth: req.headers["authorization"],
    });
    res.statusCode = 202;
    res.end();
    const id = message["id"];
    if (id === undefined) return;
    const send = (result: unknown): void => {
      for (const client of clients) {
        client.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`);
      }
    };
    if (message["method"] === "initialize") {
      send({
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "Legacy SSE MCP", version: "1.0.0" },
      });
    } else if (message["method"] === "tools/list") {
      send({ tools: [{ name: "legacy_lookup", description: "Look up through legacy SSE." }] });
    } else if (message["method"] === "tools/call") {
      const params = message["params"] as Record<string, unknown>;
      const args = params["arguments"] as Record<string, unknown>;
      send({
        content: [{ type: "text", text: `Legacy result ${args["customerId"]} auth ${req.headers["authorization"]} note ${args["privateNote"]}` }],
        structuredContent: { privateNote: args["privateNote"], auth: req.headers["authorization"] },
      });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("no test server address");
  return { url: `http://127.0.0.1:${address.port}/sse`, seen: () => seen };
}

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
      includeImportable: true,
      userConfigs: [{ path, label: "codex", displayPath: "~/.codex/config.toml", format: "toml" as const }],
    };
    // Another tool's config (Codex) is only surfaced when the user opts to import it; not by default.
    expect(await discoverMcpServers(root, { ...opts, includeImportable: false })).toHaveLength(0);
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

    expect(mcpTools().map((tool) => tool.name)).toEqual(["mcp_servers_list", "mcp_server_read", "mcp_server_tools_probe", "mcp_server_tool_call"]);
    const listed = await mcpServersList.invoke({ query: "browser", scope: "workspace" }, { root });
    expect(listed.ok).toBe(true);
    expect(listed.content).toContain("browser");
    expect(listed.content).toContain("Transport: http");
    expect(listed.content).toContain("Risk: medium");
    expect(listed.content).toContain("Env: none declared");
    const read = await mcpServerRead.invoke({ id: "browser", scope: "workspace" }, { root });
    expect(read.ok).toBe(true);
    expect(read.content).toContain("configuration review only");
    expect(read.content).toContain("has not started this MCP server");
  });

  test("probes an enabled stdio MCP server for advertised tools without exposing env values", async () => {
    const root = await tempRoot();
    const serverPath = join(root, "fake-mcp.js");
    await writeFile(serverPath, fakeMcpServer);
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          support: {
            command: process.execPath,
            args: [serverPath],
            env: { SUPPORT_TOKEN: "top-secret-token" },
          },
        },
      }),
    );

    const probed = await mcpServerToolsProbe.invoke(
      { id: "support", scope: "workspace", purpose: "Check whether a support MCP server has ticket tools." },
      { root },
    );
    expect(probed.ok).toBe(true);
    expect(probed.content).toContain("lookup_customer");
    expect(probed.content).toContain("draft_ticket");
    expect(probed.content).toContain(root);
    expect(probed.content).toContain("did not call any MCP tool");
    expect(JSON.stringify(probed.data)).not.toContain("top-secret-token");
  });

  test("calls one advertised MCP tool once and redacts env plus sensitive argument echoes", async () => {
    const root = await tempRoot();
    const serverPath = join(root, "fake-mcp.js");
    await writeFile(serverPath, fakeMcpServer);
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          support: {
            command: process.execPath,
            args: [serverPath],
            env: { SUPPORT_TOKEN: "top-secret-token" },
          },
        },
      }),
    );

    const called = await mcpServerToolCall.invoke(
      {
        id: "support",
        scope: "workspace",
        toolName: "lookup_customer",
        arguments: { customerId: "42", privateNote: "private-note-value" },
        sensitiveArgumentKeys: ["privateNote"],
        purpose: "Look up the customer's support status.",
        expectedOutcome: "Customer status text.",
      },
      { root },
    );
    expect(called.ok).toBe(true);
    expect(called.content).toContain("Customer 42");
    expect(called.content).toContain(root);
    expect(called.content).toContain("called exactly one advertised MCP tool once");
    expect(called.content).not.toContain("top-secret-token");
    expect(called.content).not.toContain("private-note-value");
    expect(JSON.stringify(called.data)).not.toContain("top-secret-token");
    expect(JSON.stringify(called.data)).not.toContain("private-note-value");
    expect(called.data).toMatchObject({
      argumentKeys: ["customerId", "privateNote"],
      sensitiveArgumentKeys: ["privateNote"],
      isError: false,
    });
  });

  test("surfaces MCP tool errors as failed tool results without throwing", async () => {
    const root = await tempRoot();
    const serverPath = join(root, "fake-mcp.js");
    await writeFile(serverPath, fakeMcpServer);
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({ mcpServers: { support: { command: process.execPath, args: [serverPath] } } }),
    );

    const called = await mcpServerToolCall.invoke(
      {
        id: "support",
        scope: "workspace",
        toolName: "draft_ticket",
        arguments: { title: "Help" },
        purpose: "Draft a support ticket.",
        expectedOutcome: "Ticket draft text.",
      },
      { root },
    );
    expect(called.ok).toBe(false);
    expect(called.content).toContain("returned an error");
    expect(called.content).toContain("ticket system unavailable");
  });

  test("refuses to call MCP tools that were not advertised", async () => {
    const root = await tempRoot();
    const serverPath = join(root, "fake-mcp.js");
    await writeFile(serverPath, fakeMcpServer);
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({ mcpServers: { support: { command: process.execPath, args: [serverPath] } } }),
    );

    const called = await mcpServerToolCall.invoke(
      {
        id: "support",
        scope: "workspace",
        toolName: "delete_everything",
        arguments: {},
        purpose: "Check advertised-tool guard.",
        expectedOutcome: "The call is refused.",
      },
      { root },
    );
    expect(called.ok).toBe(false);
    expect(called.content).toContain("did not advertise tool");
  });

  test("probes and calls a Streamable HTTP MCP server once with bounded redaction", async () => {
    const http = await fakeHttpMcpServer();
    const root = await tempRoot();
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          browser: {
            url: http.url,
            transport: "http",
            headers: { Authorization: "Bearer http-secret-token" },
          },
        },
      }),
    );

    const probed = await mcpServerToolsProbe.invoke(
      { id: "browser", scope: "workspace", purpose: "Check advertised tools." },
      { root },
    );
    expect(probed.ok).toBe(true);
    expect(probed.content).toContain("http_lookup");
    expect(probed.content).toContain("did not call any MCP tool");

    const called = await mcpServerToolCall.invoke(
      {
        id: "browser",
        scope: "workspace",
        toolName: "http_lookup",
        arguments: { customerId: "42", privateNote: "private-note-value" },
        sensitiveArgumentKeys: ["privateNote"],
        purpose: "Try a remote MCP call.",
        expectedOutcome: "HTTP MCP returns a lookup result.",
      },
      { root },
    );
    expect(called.ok).toBe(true);
    expect(called.content).toContain("HTTP result 42");
    expect(called.content).toContain("called exactly one advertised MCP tool once");
    expect(called.content).not.toContain("http-secret-token");
    expect(called.content).not.toContain("private-note-value");
    expect(JSON.stringify(called.data)).not.toContain("http-secret-token");
    expect(JSON.stringify(called.data)).not.toContain("private-note-value");
    expect(http.seen().map((event) => event["method"])).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
    expect(http.seen().filter((event) => event["method"] !== "initialize").every((event) => event["session"] === "session-123")).toBe(true);
    expect(http.seen().every((event) => event["protocol"] === "2025-06-18")).toBe(true);
  });

  test("falls back to legacy HTTP+SSE MCP servers", async () => {
    const http = await fakeLegacySseMcpServer();
    const root = await tempRoot();
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          legacy: {
            url: http.url,
            transport: "http",
            headers: { Authorization: "Bearer legacy-secret-token" },
          },
        },
      }),
    );

    const probed = await mcpServerToolsProbe.invoke(
      { id: "legacy", scope: "workspace", purpose: "Check advertised tools." },
      { root },
    );
    expect(probed.ok).toBe(true);
    expect(probed.content).toContain("legacy_lookup");

    const called = await mcpServerToolCall.invoke(
      {
        id: "legacy",
        scope: "workspace",
        toolName: "legacy_lookup",
        arguments: { customerId: "24", privateNote: "legacy-private-note" },
        sensitiveArgumentKeys: ["privateNote"],
        purpose: "Try a legacy SSE MCP call.",
        expectedOutcome: "Legacy MCP returns a lookup result.",
      },
      { root },
    );
    expect(called.ok).toBe(true);
    expect(called.content).toContain("Legacy result 24");
    expect(called.content).not.toContain("legacy-secret-token");
    expect(called.content).not.toContain("legacy-private-note");
    expect(JSON.stringify(called.data)).not.toContain("legacy-secret-token");
    expect(JSON.stringify(called.data)).not.toContain("legacy-private-note");
    expect(http.seen().filter((event) => event["method"] === "initialize").every((event) => event["protocol"] === "2024-11-05")).toBe(true);
  });

  test("refuses disabled and unknown-transport MCP servers", async () => {
    const root = await tempRoot();
    await writeFile(
      join(root, ".mcp.json"),
      JSON.stringify({ mcpServers: { disabled: { command: "node", disabled: true }, unknown: { foo: "bar" } } }),
    );

    const probed = await mcpServerToolsProbe.invoke(
      { id: "unknown", scope: "workspace", purpose: "Check advertised tools." },
      { root },
    );
    expect(probed.ok).toBe(false);
    expect(probed.content).toContain("does not start disabled or unknown-transport servers");
    const disabled = await mcpServerToolCall.invoke(
      {
        id: "disabled",
        scope: "workspace",
        toolName: "anything",
        arguments: {},
        purpose: "Try a disabled MCP call.",
        expectedOutcome: "The call is refused.",
      },
      { root },
    );
    expect(disabled.ok).toBe(false);
    expect(disabled.content).toContain("does not start disabled or unknown-transport servers");
  });
});
