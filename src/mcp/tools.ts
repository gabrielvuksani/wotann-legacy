import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import type { McpServerDocument, McpServerSummary } from "./discovery";
import { discoverMcpServers, readMcpServer } from "./discovery";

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
  return [mcpServersList, mcpServerRead];
}
