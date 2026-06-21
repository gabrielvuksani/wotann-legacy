import { readdir } from "node:fs/promises";

import { deriveFromSession } from "./derived";
import { eventText } from "./payload";
import { applyHonestyCorrections } from "./corrected";
import { projectOfSession } from "../projects/assignment";
import { accessOfSession } from "../access/level";
import type { AccessLevel } from "../access/level";
import { modelOfSession } from "../providers/selection";
import type { SessionEvent } from "./types";

const FILE_SUFFIX = ".session.jsonl";
const MAX_LEN = 200;
const TITLE_WORDS = 4;
const TITLE_MAX_LEN = 34;
const TRAILING_TITLE_WORDS = new Set(["a", "an", "and", "at", "for", "from", "i", "in", "my", "of", "on", "or", "the", "to", "with"]);
const PROMPT_PREFIXES = [
  /^handle\s+this:?\s+/i,
  /^hey\s+wotann[:,]?\s+/i,
  /^wotann[:,]?\s+/i,
  /^can\s+you\s+please\s+/i,
  /^could\s+you\s+please\s+/i,
  /^would\s+you\s+please\s+/i,
  /^can\s+you\s+/i,
  /^could\s+you\s+/i,
  /^would\s+you\s+/i,
  /^reply\s+with\s+exactly\s+/i,
  /^reply\s+exactly\s+/i,
  /^respond\s+with\s+exactly\s+/i,
  /^say\s+exactly\s+/i,
  /^please\s+/i,
  /^i\s+need\s+you\s+to\s+/i,
  /^help\s+me\s+with:?\s+/i,
  /^help\s+me:?\s+/i,
  /^take\s+care\s+of:?\s+/i,
  /^look\s+into:?\s+/i,
];

/** A one-line description of a session, for a conversation list or a pick-up card. */
export interface SessionSummary {
  readonly id: string;
  readonly title: string;
  readonly preview: string;
  readonly messageCount: number;
  readonly lastActivity: string;
  /** The project this chat is filed under, or null for a loose chat. Lets the sidebar group it. */
  readonly projectId: string | null;
  /** How much this conversation may do on its own (Ask first / Read only / Full access). */
  readonly accessLevel: AccessLevel;
  /** The conversation's chosen model, or null to use the provider default. Feeds the composer pill. */
  readonly model: string | null;
  /** The conversation's chosen reasoning effort, or null for the model's default. */
  readonly effort: string | null;
  /** The conversation's pinned provider kind, or null when it follows the active provider. */
  readonly provider: string | null;
  /** Latest client surface that sent a user message, for cross-device pickup context. */
  readonly lastClient: { readonly surface: string; readonly deviceName?: string } | null;
}

/** Collapse whitespace to single spaces, trim, and bound the length so payloads stay small. */
function oneLine(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > MAX_LEN ? collapsed.slice(0, MAX_LEN) : collapsed;
}

function stripPromptPrefix(text: string): string {
  let title = text;
  for (const prefix of PROMPT_PREFIXES) title = title.replace(prefix, "");
  return title.trim();
}

/** Short, whole-word title for native lists. The full first message stays available as preview. */
function sessionTitle(text: string): string {
  const firstSentence = oneLine(text).split(/[.!?;,]/)[0]?.trim() ?? "";
  let words = stripPromptPrefix(firstSentence)
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean)
    .slice(0, TITLE_WORDS);
  if (words.length === 0) words = firstSentence.split(/\s+/).filter(Boolean).slice(0, TITLE_WORDS);
  while (words.length > 1 && words.join(" ").length > TITLE_MAX_LEN) words.pop();
  while (words.length > 1 && TRAILING_TITLE_WORDS.has(words[words.length - 1]!.toLowerCase())) words.pop();
  const title = words.join(" ");
  return title === "" ? "Conversation" : title[0]!.toUpperCase() + title.slice(1);
}

function clientOrigin(data: unknown): { readonly surface: string; readonly deviceName?: string } | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const client = (data as Record<string, unknown>)["client"];
  if (typeof client !== "object" || client === null || Array.isArray(client)) return null;
  const record = client as Record<string, unknown>;
  const surface = typeof record["surface"] === "string" ? record["surface"].trim() : "";
  const deviceName = typeof record["deviceName"] === "string" ? oneLine(record["deviceName"]).slice(0, 80) : "";
  if (surface.length === 0) return null;
  return { surface, ...(deviceName.length > 0 ? { deviceName } : {}) };
}

/**
 * Derive a session's summary from its event log (pure). The title is the first thing the user
 * said, the preview is the most recent message either way, and the count is how many turns the
 * user took. An empty log has no summary.
 */
export function summarizeEvents(id: string, events: readonly SessionEvent[]): SessionSummary | null {
  if (events.length === 0) return null;
  let title = "";
  let preview = "";
  let messageCount = 0;
  let lastClient: { readonly surface: string; readonly deviceName?: string } | null = null;
  // Preview the HONEST rewrite of a contradicted turn, never the overclaim - the projection only rewrites
  // answer text, so the user-message-derived title, count, and client stay identical to the raw log.
  for (const event of applyHonestyCorrections(events)) {
    const text = eventText(event.data);
    if (text === null) continue;
    if (event.kind === "user_message") {
      messageCount += 1;
      if (title === "") title = text;
      preview = text;
      lastClient = clientOrigin(event.data) ?? lastClient;
    } else if (event.kind === "assistant_message") {
      preview = text;
    }
  }
  if (title === "" && preview === "") return null;
  const selection = modelOfSession(events);
  return {
    id,
    title: sessionTitle(title || preview),
    preview: oneLine(preview),
    messageCount,
    lastActivity: events[events.length - 1]!.at,
    projectId: projectOfSession(events),
    accessLevel: accessOfSession(events),
    model: selection?.model ?? null,
    effort: selection?.effort ?? null,
    provider: selection?.provider ?? null,
    lastClient,
  };
}

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Summarize every session in a directory, newest activity first. A missing directory lists
 * nothing; empty logs and non-session files are skipped, and a single unreadable log never
 * breaks the whole list.
 */
export async function listSessionSummaries(dir: string): Promise<SessionSummary[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  const summaries: SessionSummary[] = [];
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const id = name.slice(0, -FILE_SUFFIX.length);
    try {
      // Cached until the log changes: every list call re-summarized every session before this.
      const summary = await deriveFromSession("summary", dir, id, (events) => summarizeEvents(id, events));
      if (summary !== null) summaries.push(summary);
    } catch {
      continue; // a malformed or oddly-named log should not sink the rest
    }
  }
  summaries.sort((a, b) => (a.lastActivity < b.lastActivity ? 1 : a.lastActivity > b.lastActivity ? -1 : 0));
  return summaries;
}
