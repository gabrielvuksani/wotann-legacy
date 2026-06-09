import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import type { McpServerDocument, McpServerSummary } from "./discovery";
import { discoverMcpServers, readLaunchableMcpServer, readMcpServer } from "./discovery";
import { probeMcpServerTools } from "./probe";

const mcpScopeSchema = z.enum(["workspace", "user", "all"]).optional();

function commandLine(server: McpServerSummary): string {
  if (server.command) return [server.command, ...server.args].join(" ");
  if (server.url) return server.url;
  return "No command or URL declared";
}

function listContent(servers: readonly McpServerSummary[]): string {
  if (servers.length === 0) return "No configured MCP servers found.";
  return servers
    .map((server) => [
      `${server.name} (${server.id})`,
      `Source: ${server.sourceLabel} ${server.path}`,
      `Transport: ${server.transport}${server.disabled ? " (disabled)" : ""}`,
      `Target: ${commandLine(server)}`,
      server.envKeys.length > 0 ? `Env: ${server.envKeys.join(", ")} (values redacted)` : "Env: none declared",
    ].join("\n"))
    .join("\n\n");
}

function summaryJson(server: McpServerSummary): Json {
  return {
    id: server.id,
    name: server.name,
    source: server.source,
    sourceLabel: server.sourceLabel,
    path: server.path,
    transport: server.transport,
    command: server.command ?? null,
    url: server.url ?? null,
    args: [...server.args],
    envKeys: [...server.envKeys],
    disabled: server.disabled,
  };
}

function documentJson(server: McpServerDocument): Json {
  return {
    ...(summaryJson(server) as Record<string, Json>),
    redactedConfig: server.redactedConfig,
  };
}

function probedToolsContent(serverName: string, serverInfo: string | null, tools: readonly { readonly name: string; readonly description: string }[], truncated: boolean): string {
  const header = serverInfo === null ? `MCP server ${serverName} advertised tools:` : `MCP server ${serverName} (${serverInfo}) advertised tools:`;
  if (tools.length === 0) return `${header}\nNo tools were advertised.`;
  const lines = tools.map((tool) => `- ${tool.name}${tool.description ? `: ${tool.description}` : ""}`);
  return [header, ...lines, truncated ? "- ...truncated" : ""].filter(Boolean).join("\n");
}

export const mcpServersList = defineTool({
  name: "mcp_servers_list",
  description:
    "List configured MCP servers from workspace and known user config files, redacting secrets. This only reviews configuration; it does not start servers.",
  risk: "safe",
  schema: z.object({
    query: z.string().min(1).optional(),
    limit: z.number().int().positive().max(50).optional(),
    scope: mcpScopeSchema,
  }),
  async run(args, ctx) {
    const servers = await discoverMcpServers(ctx.root, args);
    return { ok: true, content: listContent(servers), data: { servers: servers.map(summaryJson) } };
  },
});

export const mcpServerToolsProbe = defineTool({
  name: "mcp_server_tools_probe",
  description:
    "With user approval, start one configured stdio MCP server briefly, run initialize/tools-list, report its advertised tools, then stop it. Does not call MCP tools.",
  risk: "caution",
  schema: z.object({
    id: z.string().min(1),
    scope: mcpScopeSchema,
    purpose: z.string().min(1).max(500).describe("Why listing this MCP server's live tools helps the current task."),
    timeoutMs: z.number().int().positive().max(15_000).optional(),
  }),
  async run(args, ctx) {
    const server = await readLaunchableMcpServer(ctx.root, args.id, { scope: args.scope });
    if (server === null) {
      return {
        ok: false,
        content:
          `No enabled stdio MCP server found for ${JSON.stringify(args.id)}. ` +
          "mcp_server_tools_probe does not start disabled, HTTP, or unknown-transport servers.",
      };
    }
    const result = await probeMcpServerTools(server, { timeoutMs: args.timeoutMs, cwd: ctx.root });
    return {
      ok: true,
      content: [
        probedToolsContent(server.name, result.serverInfo, result.tools, result.truncated),
        "",
        "Boundary: Wotann only listed advertised MCP tools. It did not call any MCP tool or grant this server ongoing access.",
      ].join("\n"),
      data: {
        server: summaryJson(server),
        purpose: args.purpose,
        serverInfo: result.serverInfo,
        tools: result.tools.map((tool) => ({ name: tool.name, description: tool.description })),
        truncated: result.truncated,
      },
    };
  },
});

export const mcpServerRead = defineTool({
  name: "mcp_server_read",
  description:
    "Read one configured MCP server entry by id from mcp_servers_list with secret values redacted. This is read-only configuration review.",
  risk: "safe",
  schema: z.object({
    id: z.string().min(1),
    scope: mcpScopeSchema,
  }),
  async run(args, ctx) {
    const server = await readMcpServer(ctx.root, args.id, { scope: args.scope });
    if (server === null) return { ok: false, content: `No configured MCP server found for ${JSON.stringify(args.id)}.` };
    const rendered = JSON.stringify(server.redactedConfig, null, 2);
    return {
      ok: true,
      content: [
        `MCP server: ${server.name}`,
        `Source: ${server.sourceLabel} ${server.path}`,
        `Transport: ${server.transport}${server.disabled ? " (disabled)" : ""}`,
        `Target: ${commandLine(server)}`,
        "",
        "Redacted config:",
        rendered,
        "",
        "Note: this is configuration review only. Wotann has not started this MCP server or verified its tools.",
      ].join("\n"),
      data: { server: documentJson(server) },
    };
  },
});

export function mcpTools(): readonly RegisteredTool[] {
  return [mcpServersList, mcpServerRead, mcpServerToolsProbe];
}
