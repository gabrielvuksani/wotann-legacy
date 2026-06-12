import { z } from "zod";

import { importConversationText, IMPORT_SOURCES } from "../../session-imports/jsonl";
import type { Json } from "../../shared/json";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  text: z.string().min(1).max(250_000),
  source: z.enum(IMPORT_SOURCES).optional(),
  path: z.string().min(1).max(512).optional(),
}).strict();

/** Import a bounded JSONL conversation payload sent over the paired link. */
export const method = defineMethod({
  name: "imports.runText",
  params: paramsSchema,
  async handle(params, ctx) {
    return await importConversationText(ctx.services.sessionsDir, params.text, {
      source: params.source,
      importPath: params.path ?? "inline-jsonl",
    }) as unknown as Json;
  },
});
