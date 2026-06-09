import { z } from "zod";

import { readRunnableMcpServer } from "../../mcp/discovery";
import { probeMcpServerTools } from "../../mcp/probe";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const scopeSchema = z.enum(["workspace", "user", "all"]).optional();

function toolJson(tool: { readonly name: string; readonly description: string }): Json {
  return {
    name: tool.name,
    description: tool.description,
  };
}

/** User-triggered native readiness check: briefly connects, lists advertised MCP tools, then disconnects. */
export const method = defineMethod({
  name: "mcp.server.probe",
  params: z.object({
    id: z.string().min(1),
    scope: scopeSchema,
    timeoutMs: z.number().int().min(500).max(15_000).optional(),
  }).strict(),
  async handle(params, ctx) {
    const server = await readRunnableMcpServer(ctx.services.workspaceRoot, params.id, { scope: params.scope });
    if (server === null) {
      throw new RpcInvalidParams(
        `No enabled stdio or HTTP MCP server found for ${JSON.stringify(params.id)}. Disabled or unknown-transport servers cannot be checked.`,
      );
    }
    const probe = await probeMcpServerTools(server, { timeoutMs: params.timeoutMs, cwd: ctx.services.workspaceRoot });
    return {
      probe: {
        serverName: probe.serverName,
        serverInfo: probe.serverInfo,
        tools: probe.tools.map(toolJson),
        toolCount: probe.tools.length,
        truncated: probe.truncated,
        boundary: "Wotann listed advertised MCP tools once, then disconnected. It did not call any MCP tool or grant ongoing access.",
      },
    };
  },
});
