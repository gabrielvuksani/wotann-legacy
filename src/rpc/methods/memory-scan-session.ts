import { z } from "zod";

import type { CapturedMemory } from "../../memory/capture";
import {
  defaultMemoryPrivacy,
  memoryPrivacyAllowsCapture,
  memoryPrivacyAllowsKindCapture,
  memoryPrivacyRequiresReview,
  readMemoryPrivacy,
} from "../../memory/privacy";
import { memoryScanTurns } from "../../memory/session-scan";
import { appendEvent, readEvents } from "../../sessions/store";
import type { Json } from "../../shared/json";
import { defineMethod, type RpcContext } from "../method";
import { sessionSummaryMap, wireMemory, wireMemorySuggestion } from "../memory-review";

const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

async function currentPrivacy(ctx: RpcContext) {
  if (ctx.services.memoryPrivacy !== undefined) return await ctx.services.memoryPrivacy();
  if (ctx.services.memoryPrivacyPath !== undefined) return await readMemoryPrivacy(ctx.services.memoryPrivacyPath);
  return defaultMemoryPrivacy;
}

function skipReason(learning: string, captureKinds: readonly string[]): string | undefined {
  if (learning === "off") return "learning_paused";
  if (captureKinds.length === 0) return "capture_kinds_empty";
  return undefined;
}

/**
 * Explicit user-controlled memory capture for an existing conversation. It reuses the same deterministic
 * and model-assisted extractors as turn-end capture, but runs only when the user asks from a review UI.
 */
export const method = defineMethod({
  name: "memory.scanSession",
  params: z.object({
    sessionId: sessionIdSchema,
    limit: z.number().int().min(1).max(20).optional(),
  }),
  async handle(params, ctx) {
    const store = ctx.services.memory;
    const privacy = await currentPrivacy(ctx);
    const receipt = {
      scannedTurns: 0,
      capturedCount: 0,
      suggestedCount: 0,
      skippedKindCount: 0,
      extractionErrorCount: 0,
      ...(skipReason(privacy.learning, privacy.captureKinds) ? { skippedReason: skipReason(privacy.learning, privacy.captureKinds) } : {}),
    };
    if (store === undefined || !memoryPrivacyAllowsCapture(privacy)) {
      await appendEvent(ctx.services.sessionsDir, params.sessionId, { kind: "memory_scan", data: receipt as Json });
      return { ...receipt, captured: [], suggestions: [] };
    }

    const events = await readEvents(ctx.services.sessionsDir, params.sessionId);
    const turns = memoryScanTurns(events).slice(-(params.limit ?? 12));
    const candidates: CapturedMemory[] = [];
    const seen = new Set<string>();
    const add = (candidate: CapturedMemory): void => {
      if (!memoryPrivacyAllowsKindCapture(privacy, candidate.kind)) {
        receipt.skippedKindCount += 1;
        return;
      }
      const key = `${candidate.kind}\u0000${candidate.text.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(candidate);
    };

    for (const turn of turns) {
      for (const candidate of ctx.services.captureMemory?.(turn.userText) ?? []) add(candidate);
      if (ctx.services.extractMemory !== undefined) {
        try {
          for (const candidate of await ctx.services.extractMemory({
            userText: turn.userText,
            assistantText: turn.assistantText,
          })) add(candidate);
        } catch {
          receipt.extractionErrorCount += 1;
        }
      }
    }

    const captured = [];
    const suggestions = [];
    for (const candidate of candidates) {
      if (memoryPrivacyRequiresReview(privacy)) {
        const suggestion = store.suggest({ ...candidate, source: params.sessionId });
        if (suggestion !== null) suggestions.push(suggestion);
      } else {
        captured.push(store.remember({ ...candidate, source: params.sessionId }));
      }
    }

    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    const data = {
      ...receipt,
      scannedTurns: turns.length,
      capturedCount: captured.length,
      suggestedCount: suggestions.length,
    };
    await appendEvent(ctx.services.sessionsDir, params.sessionId, { kind: "memory_scan", data: data as Json });
    return {
      ...data,
      captured: captured.map((record) => wireMemory(record, sessions)),
      suggestions: suggestions.map((suggestion) => wireMemorySuggestion(suggestion, sessions)),
    };
  },
});
