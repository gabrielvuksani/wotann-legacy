import { readdir } from "node:fs/promises";

import { deriveFromSession } from "./derived";
import { summarizeEvents } from "./summary";
import type { SessionEvent } from "./types";

const FILE_SUFFIX = ".session.jsonl";

export type MemoryActivityAction = "saved" | "suggested" | "scanned" | "recalled";

export interface RecentMemoryActivity {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly at: string;
  readonly action: MemoryActivityAction;
  readonly memoryId?: string;
  readonly memoryKind?: string;
  readonly text?: string;
  readonly scannedTurns?: number;
  readonly capturedCount?: number;
  readonly suggestedCount?: number;
  readonly skippedKindCount?: number;
  readonly extractionErrorCount?: number;
  readonly skippedReason?: string;
  readonly profileCount?: number;
  readonly relevantCount?: number;
  readonly totalCount?: number;
  readonly omittedCount?: number;
}

function rec(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Learning ledger events in one session, newest-proof fields preserved for native review surfaces.
 * With `liveIds`, saved/suggested rows for forgotten or resolved memories are dropped.
 */
export function memoryActivityForSession(
  sessionId: string,
  events: readonly SessionEvent[],
  liveIds?: ReadonlySet<string>,
): RecentMemoryActivity[] {
  const title = summarizeEvents(sessionId, events)?.title ?? "Conversation";
  const activity: RecentMemoryActivity[] = [];

  for (const event of events) {
    const data = rec(event.data);
    if (event.kind === "memory_captured" || event.kind === "memory_suggested") {
      const memoryText = text(data["text"]);
      const memoryId = text(data["id"]);
      if (memoryText === "") continue;
      if (liveIds !== undefined && memoryId !== "" && !liveIds.has(memoryId)) continue;
      activity.push({
        id: `${sessionId}-${event.seq}`,
        sessionId,
        title,
        at: event.at,
        action: event.kind === "memory_captured" ? "saved" : "suggested",
        ...(memoryId !== "" ? { memoryId } : {}),
        memoryKind: text(data["kind"]) || "fact",
        text: memoryText,
      });
    } else if (event.kind === "memory_scan") {
      activity.push({
        id: `${sessionId}-${event.seq}`,
        sessionId,
        title,
        at: event.at,
        action: "scanned",
        scannedTurns: count(data["scannedTurns"]),
        capturedCount: count(data["capturedCount"]),
        suggestedCount: count(data["suggestedCount"]),
        skippedKindCount: count(data["skippedKindCount"]),
        extractionErrorCount: count(data["extractionErrorCount"]),
        ...(text(data["skippedReason"]) !== "" ? { skippedReason: text(data["skippedReason"]) } : {}),
      });
    } else if (event.kind === "memory_recalled") {
      const totalCount = count(data["totalCount"]);
      if (totalCount === 0) continue;
      activity.push({
        id: `${sessionId}-${event.seq}`,
        sessionId,
        title,
        at: event.at,
        action: "recalled",
        profileCount: count(data["profileCount"]),
        relevantCount: count(data["relevantCount"]),
        totalCount,
        omittedCount: count(data["omittedCount"]),
      });
    }
  }

  return activity;
}

/** Recent memory learning/use activity across sessions, newest first. */
export async function recentMemoryActivity(
  dir: string,
  limit = 60,
  liveIds?: ReadonlySet<string>,
): Promise<RecentMemoryActivity[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }

  const all: RecentMemoryActivity[] = [];
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const id = name.slice(0, -FILE_SUFFIX.length);
    try {
      // The cache holds the UNFILTERED projection (liveIds varies per call - the set of
      // still-live memories shrinks as the user forgets things); the filter runs after.
      const rows = await deriveFromSession("memory-activity", dir, id, (events) =>
        memoryActivityForSession(id, events),
      );
      all.push(...rows.filter((row) => rowPassesLiveFilter(row, liveIds)));
    } catch {
      continue;
    }
  }
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.slice(0, limit);
}

/** The same drop rule memoryActivityForSession applies inline when given liveIds. */
function rowPassesLiveFilter(row: RecentMemoryActivity, liveIds?: ReadonlySet<string>): boolean {
  if (liveIds === undefined) return true;
  if (row.action !== "saved" && row.action !== "suggested") return true;
  return row.memoryId === undefined || liveIds.has(row.memoryId);
}
