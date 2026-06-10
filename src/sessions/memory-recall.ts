import { readdir } from "node:fs/promises";

import { readEvents } from "./store";
import { summarizeEvents } from "./summary";
import type { SessionEvent } from "./types";

const FILE_SUFFIX = ".session.jsonl";

export interface RecentRecallMemory {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly source: string;
  readonly createdAt: string;
}

export interface RecentMemoryRecall {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly at: string;
  readonly profileCount: number;
  readonly relevantCount: number;
  readonly totalCount: number;
  readonly omittedCount: number;
  readonly memories: readonly RecentRecallMemory[];
}

export interface MemoryRecallSummaryItem {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly source: string;
  readonly createdAt: string;
  readonly useCount: number;
  readonly sessionCount: number;
  readonly lastUsedAt: string;
}

export interface MemoryRecallSourceSummary {
  readonly source: string;
  readonly useCount: number;
  readonly memoryCount: number;
  readonly lastUsedAt: string;
}

export interface MemoryRecallSummary {
  readonly turnCount: number;
  readonly memoryUseCount: number;
  readonly uniqueMemoryCount: number;
  readonly topMemories: readonly MemoryRecallSummaryItem[];
  readonly topSources: readonly MemoryRecallSourceSummary[];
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

function recalledMemory(value: unknown): RecentRecallMemory | null {
  const data = rec(value);
  const id = text(data["id"]);
  const memoryText = text(data["text"]);
  if (id === "" || memoryText === "") return null;
  return {
    id,
    kind: text(data["kind"]) || "fact",
    text: memoryText,
    source: text(data["source"]),
    createdAt: text(data["createdAt"]),
  };
}

function recalledMemories(value: unknown): readonly RecentRecallMemory[] {
  if (!Array.isArray(value)) return [];
  return value.map(recalledMemory).filter((memory): memory is RecentRecallMemory => memory !== null);
}

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Memory recall events in one session, newest-proof fields preserved for native review surfaces.
 * When `liveIds` is given, memories the user has since forgotten (or retention pruned) are dropped
 * from the visible list and counted as omitted instead, so deleted text never resurfaces here.
 */
export function memoryRecallForSession(
  sessionId: string,
  events: readonly SessionEvent[],
  liveIds?: ReadonlySet<string>,
): RecentMemoryRecall[] {
  const title = summarizeEvents(sessionId, events)?.title ?? "Conversation";
  const recall: RecentMemoryRecall[] = [];

  for (const event of events) {
    if (event.kind !== "memory_recalled") continue;
    const data = rec(event.data);
    const logged = recalledMemories(data["memories"]);
    const memories = liveIds === undefined ? logged : logged.filter((memory) => liveIds.has(memory.id));
    const dropped = logged.length - memories.length;
    const totalCount = count(data["totalCount"], logged.length);
    if (totalCount === 0 && memories.length === 0) continue;
    recall.push({
      id: `${sessionId}-${event.seq}`,
      sessionId,
      title,
      at: event.at,
      profileCount: count(data["profileCount"]),
      relevantCount: count(data["relevantCount"]),
      totalCount,
      omittedCount: count(data["omittedCount"], Math.max(0, totalCount - logged.length)) + dropped,
      memories,
    });
  }

  return recall;
}

/** Recent memory recall across sessions, newest first. A missing or corrupt session never sinks the feed. */
export async function recentMemoryRecall(
  dir: string,
  limit = 40,
  liveIds?: ReadonlySet<string>,
): Promise<RecentMemoryRecall[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }

  const all: RecentMemoryRecall[] = [];
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const id = name.slice(0, -FILE_SUFFIX.length);
    try {
      all.push(...memoryRecallForSession(id, await readEvents(dir, id), liveIds));
    } catch {
      continue;
    }
  }
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.slice(0, limit);
}

/** Aggregate recent recall receipts into the memories and sources most often influencing answers. */
export async function memoryRecallSummary(
  dir: string,
  limit = 200,
  liveIds?: ReadonlySet<string>,
): Promise<MemoryRecallSummary> {
  const recall = await recentMemoryRecall(dir, limit, liveIds);
  const byMemory = new Map<string, { memory: RecentRecallMemory; useCount: number; sessions: Set<string>; lastUsedAt: string }>();
  const bySource = new Map<string, { useCount: number; memories: Set<string>; lastUsedAt: string }>();
  let memoryUseCount = 0;

  for (const entry of recall) {
    for (const memory of entry.memories) {
      memoryUseCount += 1;
      const found = byMemory.get(memory.id);
      if (found === undefined) {
        byMemory.set(memory.id, { memory, useCount: 1, sessions: new Set([entry.sessionId]), lastUsedAt: entry.at });
      } else {
        found.useCount += 1;
        found.sessions.add(entry.sessionId);
        if (found.lastUsedAt < entry.at) found.lastUsedAt = entry.at;
      }

      const source = memory.source || "unknown";
      const sourceFound = bySource.get(source);
      if (sourceFound === undefined) {
        bySource.set(source, { useCount: 1, memories: new Set([memory.id]), lastUsedAt: entry.at });
      } else {
        sourceFound.useCount += 1;
        sourceFound.memories.add(memory.id);
        if (sourceFound.lastUsedAt < entry.at) sourceFound.lastUsedAt = entry.at;
      }
    }
  }

  const memoryRank = (a: MemoryRecallSummaryItem, b: MemoryRecallSummaryItem): number =>
    b.useCount - a.useCount || (a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : 0);
  const sourceRank = (a: MemoryRecallSourceSummary, b: MemoryRecallSourceSummary): number =>
    b.useCount - a.useCount || (a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : 0);

  const topMemories = [...byMemory.entries()].map(([id, item]) => ({
    id,
    kind: item.memory.kind,
    text: item.memory.text,
    source: item.memory.source,
    createdAt: item.memory.createdAt,
    useCount: item.useCount,
    sessionCount: item.sessions.size,
    lastUsedAt: item.lastUsedAt,
  })).sort(memoryRank).slice(0, 12);

  const topSources = [...bySource.entries()].map(([source, item]) => ({
    source,
    useCount: item.useCount,
    memoryCount: item.memories.size,
    lastUsedAt: item.lastUsedAt,
  })).sort(sourceRank).slice(0, 8);

  return {
    turnCount: recall.length,
    memoryUseCount,
    uniqueMemoryCount: byMemory.size,
    topMemories,
    topSources,
  };
}
