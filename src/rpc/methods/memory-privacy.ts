import { z } from "zod";
import type { MemoryPrivacySettings } from "../../memory/privacy";
import { readMemoryPrivacy } from "../../memory/privacy";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

function wirePrivacy(privacy: MemoryPrivacySettings): Json {
  return {
    storage: privacy.storage,
    sync: privacy.sync,
    learning: privacy.learning,
    retentionDays: privacy.retentionDays,
    captureKinds: privacy.captureKinds,
  };
}

/** Return the durable-memory privacy policy. Memory is local-only; this reports whether learning writes. */
export const method = defineMethod({
  name: "memory.privacy",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.memoryPrivacyPath;
    if (path === undefined) throw new RpcInvalidParams("memory privacy store is not configured");
    return { privacy: wirePrivacy(await readMemoryPrivacy(path)) };
  },
});
