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

/** Memory recall events in one session, newest-proof fields preserved for native review surfaces. */
export function memoryRecallForSession(sessionId: string, events: readonly SessionEvent[]): RecentMemoryRecall[] {
  const title = summarizeEvents(sessionId, events)?.title ?? "Conversation";
  const recall: RecentMemoryRecall[] = [];

  for (const event of events) {
    if (event.kind !== "memory_recalled") continue;
    const data = rec(event.data);
    const memories = recalledMemories(data["memories"]);
    const totalCount = count(data["totalCount"], memories.length);
    if (totalCount === 0 && memories.length === 0) continue;
    recall.push({
      id: `${sessionId}-${event.seq}`,
      sessionId,
      title,
      at: event.at,
      profileCount: count(data["profileCount"]),
      relevantCount: count(data["relevantCount"]),
      totalCount,
      omittedCount: count(data["omittedCount"], Math.max(0, totalCount - memories.length)),
      memories,
    });
  }

  return recall;
}

/** Recent memory recall across sessions, newest first. A missing or corrupt session never sinks the feed. */
export async function recentMemoryRecall(dir: string, limit = 40): Promise<RecentMemoryRecall[]> {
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
      all.push(...memoryRecallForSession(id, await readEvents(dir, id)));
    } catch {
      continue;
    }
  }
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.slice(0, limit);
}
