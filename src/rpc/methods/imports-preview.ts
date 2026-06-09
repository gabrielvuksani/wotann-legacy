import { isAbsolute } from "node:path";

import { z } from "zod";

import { IMPORT_SOURCES, previewConversationImportFile } from "../../session-imports/jsonl";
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

/** Inspect a local chat-history JSONL file and return the session Wotann would create. Read-only. */
export const method = defineMethod({
  name: "imports.preview",
  params: paramsSchema,
  async handle(params) {
    validateImportPath(params.path);
    return await previewConversationImportFile(params.path, { source: params.source }) as unknown as Json;
  },
});
