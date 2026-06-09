import { isAbsolute } from "node:path";

import { z } from "zod";

import { previewConversationImportDirectory } from "../../session-imports/directory";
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

/** Inspect a local folder of chat-history JSONL files and return bounded metadata only. Read-only. */
export const method = defineMethod({
  name: "imports.previewDirectory",
  params: paramsSchema,
  async handle(params) {
    validateImportDirectory(params.path);
    return await previewConversationImportDirectory(params.path, { source: params.source }) as unknown as Json;
  },
});
