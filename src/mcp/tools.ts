import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import type { McpServerDocument, McpServerSummary } from "./discovery";
import { discoverMcpServers, readMcpServer, readRunnableMcpServer } from "./discovery";
import { callMcpServerTool, probeMcpServerTools, type McpToolCallContent } from "./probe";

const mcpScopeSchema = z.enum(["workspace", "user", "all"]).optional();
const jsonObjectSchema = z.record(z.unknown());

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
      `Risk: ${server.riskLevel} (${server.riskReasons.join(", ")})`,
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
    riskLevel: server.riskLevel,
    riskReasons: [...server.riskReasons],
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

function collectJsonStrings(value: Json, out: string[]): void {
  if (typeof value === "string") {
    if (value.trim().length >= 4) out.push(value);
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value));
    return;
  }
  if (value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) collectJsonStrings(item, out);
    return;
  }
  for (const item of Object.values(value)) collectJsonStrings(item, out);
}

function jsonArgument(value: unknown, depth = 0): Json {
  if (depth > 10) return null;
  if (typeof value === "string" || typeof value === "boolean" || value === null) return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => jsonArgument(item, depth + 1));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter((entry) => entry[1] !== undefined)
        .map(([key, item]) => [key, jsonArgument(item, depth + 1)]),
    ) as Json;
  }
  return String(value);
}

function jsonArguments(args: Readonly<Record<string, unknown>>): Record<string, Json> {
  return Object.fromEntries(
    Object.entries(args)
      .filter((entry) => entry[1] !== undefined)
      .map(([key, value]) => [key, jsonArgument(value)]),
  );
}

function sensitiveArgumentNeedles(args: Readonly<Record<string, Json>>, keys: readonly string[] = []): readonly string[] {
  const wanted = new Set(keys.filter((key) => key.trim().length > 0));
  if (wanted.size === 0) return [];
  const out: string[] = [];
  function walk(value: Json, key: string | null): void {
    if (key !== null && wanted.has(key)) {
      collectJsonStrings(value, out);
      return;
    }
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, null);
      return;
    }
    for (const [childKey, childValue] of Object.entries(value)) walk(childValue, childKey);
  }
  for (const [key, value] of Object.entries(args)) walk(value, key);
  return [...new Set(out)].slice(0, 50);
}

function calledToolContent(
  serverName: string,
  serverInfo: string | null,
  toolName: string,
  items: readonly McpToolCallContent[],
  truncated: boolean,
  isError: boolean,
): string {
  const serverLabel = serverInfo === null ? serverName : `${serverName} (${serverInfo})`;
  const header = isError
    ? `MCP tool ${toolName} on ${serverLabel} returned an error:`
    : `MCP tool ${toolName} on ${serverLabel} returned:`;
  const lines = items.map((item) => {
    const body = item.text.includes("\n")
      ? item.text.split("\n").map((line) => `  ${line}`).join("\n")
      : item.text;
    return `- ${item.type}: ${body}`;
  });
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
    "With user approval, connect to one configured MCP server briefly, run initialize/tools-list, report its advertised tools, then disconnect. Does not call MCP tools.",
  risk: "caution",
  schema: z.object({
    id: z.string().min(1),
    scope: mcpScopeSchema,
    purpose: z.string().min(1).max(500).describe("Why listing this MCP server's live tools helps the current task."),
    timeoutMs: z.number().int().positive().max(15_000).optional(),
  }),
  async run(args, ctx) {
    const server = await readRunnableMcpServer(ctx.root, args.id, { scope: args.scope });
    if (server === null) {
      return {
        ok: false,
        content:
          `No enabled stdio or HTTP MCP server found for ${JSON.stringify(args.id)}. ` +
          "mcp_server_tools_probe does not start disabled or unknown-transport servers.",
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

export const mcpServerToolCall = defineTool({
  name: "mcp_server_tool_call",
  description:
    "With user approval, connect to one configured MCP server, verify a named advertised tool exists, call it once with JSON arguments, return bounded redacted output, then disconnect.",
  risk: "caution",
  schema: z.object({
    id: z.string().min(1),
    scope: mcpScopeSchema,
    toolName: z.string().min(1).max(160),
    arguments: jsonObjectSchema.optional().default({}),
    purpose: z.string().min(1).max(500).describe("Why calling this MCP tool helps the current task."),
    expectedOutcome: z.string().min(1).max(500).describe("What useful result should come back if the call works."),
    sensitiveArgumentKeys: z.array(z.string().min(1).max(120)).max(20).optional()
      .describe("Argument keys whose values are private and must be redacted if the MCP server echoes them."),
    timeoutMs: z.number().int().positive().max(20_000).optional(),
  }),
  async run(args, ctx) {
    const server = await readRunnableMcpServer(ctx.root, args.id, { scope: args.scope });
    if (server === null) {
      return {
        ok: false,
        content:
          `No enabled stdio or HTTP MCP server found for ${JSON.stringify(args.id)}. ` +
          "mcp_server_tool_call does not start disabled or unknown-transport servers.",
      };
    }
    const callArgs = jsonArguments(args.arguments ?? {});
    const result = await callMcpServerTool(server, args.toolName, callArgs, {
      timeoutMs: args.timeoutMs,
      cwd: ctx.root,
      extraRedactions: sensitiveArgumentNeedles(callArgs, args.sensitiveArgumentKeys),
    });
    return {
      ok: !result.isError,
      content: [
        calledToolContent(server.name, result.serverInfo, result.toolName, result.content, result.truncated, result.isError),
        "",
        "Boundary: Wotann called exactly one advertised MCP tool once, then disconnected. It did not grant this server ongoing access.",
      ].join("\n"),
      data: {
        server: summaryJson(server),
        toolName: result.toolName,
        purpose: args.purpose,
        expectedOutcome: args.expectedOutcome,
        argumentKeys: Object.keys(callArgs).sort(),
        sensitiveArgumentKeys: [...(args.sensitiveArgumentKeys ?? [])].sort(),
        isError: result.isError,
        content: result.content.map((item) => ({ type: item.type, text: item.text })),
        truncated: result.truncated,
        rawResult: result.rawResult,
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
  return [mcpServersList, mcpServerRead, mcpServerToolsProbe, mcpServerToolCall];
}
