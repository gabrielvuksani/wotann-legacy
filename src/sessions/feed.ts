import { readdir } from "node:fs/promises";

import { deriveFromSession } from "./derived";
import { eventText } from "./payload";
import { describeAction, isConsequential } from "./activity";
import type { SessionEvent } from "./types";

const FILE_SUFFIX = ".session.jsonl";
const MAX_LEN = 120;

/** One thing the agent did, with the conversation it happened in, for the cross-session feed. */
export interface ActivityEntry {
  readonly sessionId: string;
  readonly title: string;
  readonly text: string;
  readonly kind: "action" | "memory" | "error";
  readonly consequential: boolean;
  readonly at: string;
}

function rec(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function oneLine(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_LEN) return collapsed;
  const cut = collapsed.slice(0, MAX_LEN);
  const word = cut.lastIndexOf(" ");
  return `${word > MAX_LEN / 2 ? cut.slice(0, word) : cut}...`;
}

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0]!.toUpperCase() + text.slice(1);
}

/**
 * A session's notable activity as structured entries (pure). Reuses the same past-tense action
 * descriptions as the per-session activity log, plus memories saved and errors. The title is the
 * first thing the user said, so each entry knows which conversation it belongs to.
 */
export function activityForSession(sessionId: string, events: readonly SessionEvent[]): ActivityEntry[] {
  let title = "";
  for (const event of events) {
    if (event.kind === "user_message") {
      const text = eventText(event.data);
      if (text !== null) {
        title = oneLine(text);
        break;
      }
    }
  }

  const entries: ActivityEntry[] = [];
  for (const event of events) {
    const data = rec(event.data);
    if (event.kind === "tool_call") {
      const name = String(data["name"] ?? "");
      entries.push({
        sessionId,
        title,
        text: capitalize(describeAction(name, rec(data["arguments"]))),
        kind: "action",
        consequential: isConsequential(name),
        at: event.at,
      });
    } else if (event.kind === "memory_captured") {
      entries.push({
        sessionId,
        title,
        text: `Remembered: ${oneLine(String(data["text"] ?? ""))}`,
        kind: "memory",
        consequential: false,
        at: event.at,
      });
    } else if (event.kind === "error") {
      entries.push({
        sessionId,
        title,
        text: `Error: ${oneLine(String(data["message"] ?? ""))}`,
        kind: "error",
        consequential: false,
        at: event.at,
      });
    }
  }
  return entries;
}

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/** The most recent activity across every session, newest first, capped. */
export async function recentActivity(dir: string, limit = 60): Promise<ActivityEntry[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  const all: ActivityEntry[] = [];
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const id = name.slice(0, -FILE_SUFFIX.length);
    try {
      // Cached until the log changes: every poll re-derived every session before this.
      all.push(...(await deriveFromSession("feed", dir, id, (events) => activityForSession(id, events))));
    } catch {
      continue; // one bad log should not sink the feed
    }
  }
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return all.slice(0, limit);
}
