import { z } from "zod";
import { unsafeToRemember } from "../../memory/capture";
import type { MemoryKind } from "../../memory/types";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";
import { sessionSummaryMap, wireMemory } from "../memory-review";

const memoryKindSchema = z.enum(["profile", "preference", "fact", "episode"]);

/**
 * Correct one remembered item from the review surface. This is deliberately a correction, not a hidden
 * creation path: provenance and createdAt stay intact, and obvious secrets are refused.
 */
export const method = defineMethod({
  name: "memory.update",
  params: z
    .object({
      id: z.string().min(1),
      kind: memoryKindSchema.optional(),
      text: z.string().max(1000).optional(),
    })
    .refine((params) => params.kind !== undefined || params.text !== undefined, "give kind or text to update"),
  async handle(params, ctx) {
    const text = params.text?.trim();
    if (params.text !== undefined && (text ?? "").length === 0) {
      throw new RpcInvalidParams("memory text cannot be empty");
    }
    if (text !== undefined && unsafeToRemember(text)) {
      throw new RpcInvalidParams("memory text looks like a secret; not saving");
    }

    const record = ctx.services.memory?.update(params.id, {
      kind: params.kind as MemoryKind | undefined,
      text,
    }) ?? null;
    if (record === null) return { updated: false, memory: null };

    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    return { updated: true, memory: wireMemory(record, sessions) };
  },
});
