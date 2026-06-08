import { z } from "zod";
import {
  memoryLearningSchema,
  memoryCaptureKindsSchema,
  memoryRetentionDaysSchema,
  mutateMemoryPrivacy,
  pruneMemoryForPrivacy,
} from "../../memory/privacy";
import type { MemoryPrivacySettings } from "../../memory/privacy";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  learning: memoryLearningSchema.optional(),
  retentionDays: memoryRetentionDaysSchema.optional(),
  captureKinds: memoryCaptureKindsSchema.optional(),
}).strict();

function wirePrivacy(privacy: MemoryPrivacySettings): Json {
  return {
    storage: privacy.storage,
    sync: privacy.sync,
    learning: privacy.learning,
    retentionDays: privacy.retentionDays,
    captureKinds: privacy.captureKinds,
  };
}

/** Update durable-memory privacy. Storage stays local-only; learning and retention are user-controlled. */
export const method = defineMethod({
  name: "memory.updatePrivacy",
  params: paramsSchema,
  async handle(params, ctx) {
    const path = ctx.services.memoryPrivacyPath;
    if (path === undefined) throw new RpcInvalidParams("memory privacy store is not configured");
    const next = await mutateMemoryPrivacy(path, (current) => ({
      ...current,
      learning: params.learning ?? current.learning,
      retentionDays: params.retentionDays === undefined ? current.retentionDays : params.retentionDays,
      captureKinds: params.captureKinds === undefined ? current.captureKinds : params.captureKinds,
    }));
    const pruned = pruneMemoryForPrivacy(ctx.services.memory, next);
    return { privacy: wirePrivacy(next), pruned };
  },
});
