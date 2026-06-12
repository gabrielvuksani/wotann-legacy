import { appendFile, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import { sessionEventSchema } from "./types";
import type { SessionEvent, SessionEventInput } from "./types";

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const FILE_SUFFIX = ".session.jsonl";

/** Reject anything that could escape the sessions directory or break the filename. */
export function validateSessionId(id: string): void {
  if (!SESSION_ID_RE.test(id)) {
    throw new Error(
      `invalid sessionId ${JSON.stringify(id)} - allowed characters are [A-Za-z0-9_-], length 1-128`,
    );
  }
}

/** Absolute path to a session's log file. Validates the id first. */
export function sessionPath(dir: string, id: string): string {
  validateSessionId(id);
  return join(dir, id + FILE_SUFFIX);
}

function isENOENT(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/** The id of the most-recently-modified session in `dir`, or null if there are none. */
export async function latestSessionId(dir: string): Promise<string | null> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (isENOENT(err)) return null;
    throw err;
  }
  let newest: { id: string; mtimeMs: number } | null = null;
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const s = await stat(join(dir, name));
    if (newest === null || s.mtimeMs > newest.mtimeMs) {
      newest = { id: name.slice(0, -FILE_SUFFIX.length), mtimeMs: s.mtimeMs };
    }
  }
  return newest?.id ?? null;
}

/** Read every event for a session in order. Unknown session -> empty list. */
export async function readEvents(dir: string, id: string): Promise<SessionEvent[]> {
  const path = sessionPath(dir, id);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isENOENT(err)) return [];
    throw err;
  }

  const events: SessionEvent[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]?.trim() ?? "";
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(`corrupt session log ${path}: line ${i + 1} is not valid JSON`);
    }
    events.push(sessionEventSchema.parse(parsed));
  }
  return events;
}

// Per-file event count, guarded by the file's byte size. Re-reading and re-parsing the WHOLE
// log just to number the next line made every step of a turn O(session length) - a long-lived
// chat got visibly slower with age. The size guard keeps the cache honest: any append, delete,
// or recreate by another writer changes the byte size, which forces a recount on the slow path.
const seqCache = new Map<string, { count: number; size: number }>();

async function fileSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (err) {
    if (isENOENT(err)) return null;
    throw err;
  }
}

/**
 * Append one event to a session's log and return the stored record. The log is
 * strictly append-only: prior lines are never rewritten. `seq` is assigned as
 * (current count + 1).
 */
export async function appendEvent(
  dir: string,
  id: string,
  input: SessionEventInput,
): Promise<SessionEvent> {
  const path = sessionPath(dir, id);
  const size = await fileSize(path);
  const cached = seqCache.get(path);
  let count: number;
  if (size === null) {
    count = 0;
  } else if (cached !== undefined && cached.size === size) {
    count = cached.count;
  } else {
    count = (await readEvents(dir, id)).length;
  }
  const event: SessionEvent = {
    seq: count + 1,
    at: input.at ?? new Date().toISOString(),
    kind: input.kind,
    data: input.data,
  };
  const line = JSON.stringify(event) + "\n";
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, line, "utf8");
  seqCache.set(path, { count: count + 1, size: (size ?? 0) + Buffer.byteLength(line, "utf8") });
  return event;
}
