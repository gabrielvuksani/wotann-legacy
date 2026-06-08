import { z } from "zod";
import { pruneMemoryForPrivacy, readMemoryPrivacy } from "../../memory/privacy";
import type { MemoryKind } from "../../memory/types";
import { defineMethod } from "../method";
import { sessionSummaryMap, sourceReview } from "../memory-review";

type SourceKind = "conversation" | "manual" | "agent" | "scheduled" | "source";

const MEMORY_KINDS: readonly { readonly kind: MemoryKind; readonly label: string }[] = [
  { kind: "profile", label: "About you" },
  { kind: "preference", label: "Preferences" },
  { kind: "fact", label: "Facts" },
  { kind: "episode", label: "Moments" },
];

const SOURCE_KINDS: readonly { readonly sourceKind: SourceKind; readonly label: string }[] = [
  { sourceKind: "conversation", label: "Conversations" },
  { sourceKind: "manual", label: "Manual" },
  { sourceKind: "agent", label: "Agent" },
  { sourceKind: "scheduled", label: "Scheduled" },
  { sourceKind: "source", label: "Other" },
];

/**
 * Compact memory dashboard for native trust surfaces. This intentionally reports counts from the
 * durable store and pending suggestion queue, independent of the current list/search filters.
 */
export const method = defineMethod({
  name: "memory.overview",
  params: z.object({}),
  async handle(_params, ctx) {
    const store = ctx.services.memory;
    if (store !== undefined && ctx.services.memoryPrivacyPath !== undefined) {
      pruneMemoryForPrivacy(store, await readMemoryPrivacy(ctx.services.memoryPrivacyPath));
    }

    const snapshot = store?.overview() ?? {
      total: 0,
      byKind: [],
      bySource: [],
      pendingReview: 0,
      pendingByKind: [],
    };
    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    const sourceCounts = new Map<SourceKind, number>(SOURCE_KINDS.map(({ sourceKind }) => [sourceKind, 0]));

    const kindCounts = new Map<MemoryKind, number>(MEMORY_KINDS.map(({ kind }) => [kind, 0]));
    for (const row of snapshot.byKind) {
      kindCounts.set(row.kind, row.count);
    }
    for (const row of snapshot.bySource) {
      const source = sourceReview(row.source, sessions).sourceKind;
      sourceCounts.set(source, (sourceCounts.get(source) ?? 0) + row.count);
    }

    const pendingKindCounts = new Map<MemoryKind, number>(MEMORY_KINDS.map(({ kind }) => [kind, 0]));
    for (const row of snapshot.pendingByKind) {
      pendingKindCounts.set(row.kind, row.count);
    }

    return {
      total: snapshot.total,
      pendingReview: snapshot.pendingReview,
      sourceCount: snapshot.bySource.filter((row) => row.source.trim().length > 0).length,
      byKind: MEMORY_KINDS.map(({ kind, label }) => ({ kind, label, count: kindCounts.get(kind) ?? 0 })),
      bySourceKind: SOURCE_KINDS.map(({ sourceKind, label }) => ({
        sourceKind,
        label,
        count: sourceCounts.get(sourceKind) ?? 0,
      })),
      pendingByKind: MEMORY_KINDS.map(({ kind, label }) => ({
        kind,
        label,
        count: pendingKindCounts.get(kind) ?? 0,
      })),
    };
  },
});
