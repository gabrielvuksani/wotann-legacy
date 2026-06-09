import { z } from "zod";

import { readMcpServer, type McpServerDocument } from "../../mcp/discovery";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const scopeSchema = z.enum(["workspace", "user", "all"]).optional();

function serverJson(server: McpServerDocument): Json {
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
    redactedConfig: server.redactedConfig,
  };
}

/** Read one configured MCP server for native review surfaces. Read-only; never starts servers. */
export const method = defineMethod({
  name: "mcp.server",
  params: z.object({
    id: z.string().min(1),
    scope: scopeSchema,
  }).strict(),
  async handle(params, ctx) {
    const server = await readMcpServer(ctx.services.workspaceRoot, params.id, { scope: params.scope });
    if (server === null) throw new RpcInvalidParams(`No configured MCP server found for ${JSON.stringify(params.id)}.`);
    return { server: serverJson(server) };
  },
});
