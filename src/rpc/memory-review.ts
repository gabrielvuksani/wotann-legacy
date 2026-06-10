import { listSessionSummaries } from "../sessions/summary";
import type { SessionSummary } from "../sessions/summary";
import { pruneMemoryForPrivacy, readMemoryPrivacy } from "../memory/privacy";
import type { MemoryRecord, MemoryStore, MemorySuggestion } from "../memory/types";

export interface SourceReview {
  readonly sourceKind: "conversation" | "manual" | "agent" | "scheduled" | "source";
  readonly sourceLabel: string;
  readonly sourceSessionId: string | null;
  readonly sourceTitle: string | null;
}

export async function sessionSummaryMap(sessionsDir: string): Promise<ReadonlyMap<string, SessionSummary>> {
  return new Map((await listSessionSummaries(sessionsDir)).map((s) => [s.id, s]));
}

/** High enough to cover every memory a personal store holds; still a bounded SQL LIMIT. */
const LIVE_ID_SCAN_LIMIT = 100_000;

/**
 * Ids that may still be re-shown on review surfaces: every durable memory plus every pending
 * suggestion, after the retention policy has pruned. The recall/summary/activity surfaces replay
 * frozen memory text from the append-only session log, so without this cross-check a memory the
 * user forgot (or retention pruned) keeps resurfacing there. Undefined when durable memory is
 * disabled, so callers skip filtering instead of treating everything as forgotten.
 */
export async function liveMemoryIdSet(
  store: MemoryStore | undefined,
  privacyPath: string | undefined,
): Promise<ReadonlySet<string> | undefined> {
  if (store === undefined) return undefined;
  if (privacyPath !== undefined) {
    pruneMemoryForPrivacy(store, await readMemoryPrivacy(privacyPath));
  }
  const ids = new Set<string>();
  for (const record of store.all(LIVE_ID_SCAN_LIMIT)) ids.add(record.id);
  for (const suggestion of store.suggestions(LIVE_ID_SCAN_LIMIT)) ids.add(suggestion.id);
  return ids;
}

export function sourceReview(source: string, sessions: ReadonlyMap<string, SessionSummary>): SourceReview {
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

export function wireMemory(record: MemoryRecord, sessions: ReadonlyMap<string, SessionSummary>) {
  return {
    id: record.id,
    kind: record.kind,
    text: record.text,
    source: record.source,
    createdAt: record.createdAt,
    ...sourceReview(record.source, sessions),
  };
}

export function wireMemorySuggestion(suggestion: MemorySuggestion, sessions: ReadonlyMap<string, SessionSummary>) {
  return {
    id: suggestion.id,
    kind: suggestion.kind,
    text: suggestion.text,
    source: suggestion.source,
    createdAt: suggestion.createdAt,
    ...sourceReview(suggestion.source, sessions),
  };
}
