import { z } from "zod";
import { defineMethod } from "../method";
import { listSessionSummaries } from "../../sessions/summary";
import type { SessionSummary } from "../../sessions/summary";

interface SourceReview {
  readonly sourceKind: "conversation" | "manual" | "agent" | "scheduled" | "source";
  readonly sourceLabel: string;
  readonly sourceSessionId: string | null;
  readonly sourceTitle: string | null;
}

function sourceReview(source: string, sessions: ReadonlyMap<string, SessionSummary>): SourceReview {
  const session = sessions.get(source);
  if (session !== undefined) {
    return {
      sourceKind: "conversation",
      sourceLabel: session.title,
      sourceSessionId: session.id,
      sourceTitle: session.title,
    };
  }

  switch (source) {
    case "user":
      return { sourceKind: "manual", sourceLabel: "Manual note", sourceSessionId: null, sourceTitle: null };
    case "agent":
      return { sourceKind: "agent", sourceLabel: "Agent note", sourceSessionId: null, sourceTitle: null };
    case "scheduler":
      return { sourceKind: "scheduled", sourceLabel: "Scheduled run", sourceSessionId: null, sourceTitle: null };
    default:
      return {
        sourceKind: "source",
        sourceLabel: source.trim().length > 0 ? `Source ${source}` : "Unknown source",
        sourceSessionId: null,
        sourceTitle: null,
      };
  }
}

/**
 * What the agent remembers about you, most recent first, for the Memory tab. Read-only. Empty when
 * durable memory is disabled (the store is absent), rather than an error.
 */
export const method = defineMethod({
  name: "memory.list",
  params: z.object({ limit: z.number().int().positive().max(500).optional() }),
  async handle(params, ctx) {
    const store = ctx.services.memory;
    const records = store ? store.all(params.limit ?? 300) : [];
    const sessions = new Map((await listSessionSummaries(ctx.services.sessionsDir)).map((s) => [s.id, s]));
    return {
      memories: records.map((m) => {
        const review = sourceReview(m.source, sessions);
        return {
          id: m.id,
          kind: m.kind,
          text: m.text,
          source: m.source,
          createdAt: m.createdAt,
          ...review,
        };
      }),
    };
  },
});
