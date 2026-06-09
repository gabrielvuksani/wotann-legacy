import { isAbsolute } from "node:path";

import { z } from "zod";

import { importConversationFile, IMPORT_SOURCES } from "../../session-imports/jsonl";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  path: z.string().min(1).max(4096),
  source: z.enum(IMPORT_SOURCES).optional(),
}).strict();

function validateImportPath(path: string): void {
  if (!isAbsolute(path)) throw new RpcInvalidParams("import path must be absolute");
  if (!path.endsWith(".jsonl")) throw new RpcInvalidParams("conversation imports currently require a .jsonl file");
}

/** Import a local chat-history JSONL file into Wotann's append-only session store. Idempotent. */
export const method = defineMethod({
  name: "imports.run",
  params: paramsSchema,
  async handle(params, ctx) {
    validateImportPath(params.path);
    return await importConversationFile(ctx.services.sessionsDir, params.path, { source: params.source }) as unknown as Json;
  },
});
