import { isAbsolute } from "node:path";

import { z } from "zod";

import { importConversationDirectory } from "../../session-imports/directory";
import { IMPORT_SOURCES } from "../../session-imports/jsonl";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  path: z.string().min(1).max(4096),
  source: z.enum(IMPORT_SOURCES).optional(),
}).strict();

function validateImportDirectory(path: string): void {
  if (!isAbsolute(path)) throw new RpcInvalidParams("import directory path must be absolute");
}

/** Import every readable chat-history JSONL file in a local folder. Idempotent per conversation. */
export const method = defineMethod({
  name: "imports.runDirectory",
  params: paramsSchema,
  async handle(params, ctx) {
    validateImportDirectory(params.path);
    return await importConversationDirectory(ctx.services.sessionsDir, params.path, { source: params.source }) as unknown as Json;
  },
});
