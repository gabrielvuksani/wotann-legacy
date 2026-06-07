import { z } from "zod";
import { memoryLearningSchema, mutateMemoryPrivacy } from "../../memory/privacy";
import type { MemoryPrivacySettings } from "../../memory/privacy";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  learning: memoryLearningSchema.optional(),
}).strict();

function wirePrivacy(privacy: MemoryPrivacySettings): Json {
  return { storage: privacy.storage, sync: privacy.sync, learning: privacy.learning };
}

/** Update durable-memory privacy. Storage stays local-only; this only toggles new learning writes. */
export const method = defineMethod({
  name: "memory.updatePrivacy",
  params: paramsSchema,
  async handle(params, ctx) {
    const path = ctx.services.memoryPrivacyPath;
    if (path === undefined) throw new RpcInvalidParams("memory privacy store is not configured");
    const next = await mutateMemoryPrivacy(path, (current) => ({
      ...current,
      learning: params.learning ?? current.learning,
    }));
    return { privacy: wirePrivacy(next) };
  },
});
