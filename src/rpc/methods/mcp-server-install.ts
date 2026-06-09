import { z } from "zod";

import { installMcpServer } from "../../mcp/install";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/** Install or update one server in Wotann's own user MCP config. Does not edit third-party configs. */
export const method = defineMethod({
  name: "mcp.server.install",
  params: z.object({
    name: z.string().min(1).max(64),
    command: z.string().min(1).max(500).optional(),
    url: z.string().min(1).max(1_000).optional(),
    args: z.array(z.string().max(500)).max(40).optional(),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), z.string().max(4_000)).optional(),
    disabled: z.boolean().optional(),
  }).strict(),
  async handle(params) {
    try {
      const server = await installMcpServer(params);
      return {
        server: {
          id: server.id,
          name: server.name,
          path: server.path,
          created: server.created,
          disabled: server.disabled,
        },
      };
    } catch (err) {
      throw new RpcInvalidParams(err instanceof Error ? err.message : "Could not install MCP server.");
    }
  },
});
