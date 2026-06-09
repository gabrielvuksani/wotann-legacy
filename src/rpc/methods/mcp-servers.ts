import { z } from "zod";

import { discoverMcpServers, type McpServerSummary } from "../../mcp/discovery";
import type { Json } from "../../shared/json";
import { defineMethod } from "../method";

const scopeSchema = z.enum(["workspace", "user", "all"]).optional();

function serverJson(server: McpServerSummary): Json {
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

/** List configured MCP servers for native review surfaces. Read-only; never starts servers. */
export const method = defineMethod({
  name: "mcp.servers",
  params: z.object({
    query: z.string().min(1).optional(),
    limit: z.number().int().positive().max(50).optional(),
    scope: scopeSchema,
  }).optional(),
  async handle(params, ctx) {
    const servers = await discoverMcpServers(ctx.services.workspaceRoot, params ?? {});
    return { servers: servers.map(serverJson) };
  },
});
