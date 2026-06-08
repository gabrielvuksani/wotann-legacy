import { runOsascript, type OsascriptResult } from "../../tools/macos/osascript";
import type { ObservedAppEvent } from "../scheduler";

type Platform = typeof process.platform;

export type NotesEventExecutor = (
  script: string,
  args: readonly string[],
  opts?: { readonly timeoutMs?: number },
) => Promise<OsascriptResult>;

export interface NotesAppEventProducerOptions {
  readonly platform?: Platform;
  readonly lookBackMinutes?: number;
  readonly executor?: NotesEventExecutor;
}

const SCRIPT = `on run argv
set minutesBack to (item 1 of argv) as integer
set cutoffDate to (current date) - (minutesBack * minutes)
set AppleScript's text item delimiters to linefeed
set rows to {}
tell application "Notes"
repeat with theAccount in accounts
repeat with theFolder in folders of theAccount
repeat with theNote in (notes of theFolder whose modification date is greater than or equal to cutoffDate)
set noteId to (id of theNote) as string
set noteTitle to (name of theNote) as string
set end of rows to noteId & tab & noteTitle
end repeat
end repeat
end repeat
end tell
return rows as text
end run`;

const DEFAULT_LOOK_BACK_MINUTES = 30;
const TIMEOUT_MS = 8_000;

function eventId(rawId: string, suffix: string, fallback: string): string {
  const clean = rawId.trim() || fallback;
  return `notes:${clean}:${suffix}`;
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 120);
}

export function parseNotesAppEvents(output: string): readonly ObservedAppEvent[] {
  const events: ObservedAppEvent[] = [];
  const seen = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const clean = line.trim();
    if (clean.length === 0) continue;
    const [rawId = "", rawTitle = ""] = clean.split("\t");
    const title = cleanTitle(rawTitle);
    const generic: ObservedAppEvent = {
      id: eventId(rawId, "changed", title || clean),
      event: "Notes: note changed",
    };
    for (const event of [
      generic,
      ...(title.length > 0 && title.toLowerCase() !== "note"
        ? [{ id: eventId(rawId, "title", title), event: `Notes: ${title} changed` }]
        : []),
    ]) {
      const key = `${event.id}:${event.event}`;
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(event);
    }
  }
  return events;
}

export function createNotesAppEventProducer(
  opts: NotesAppEventProducerOptions = {},
): (now: Date) => Promise<readonly ObservedAppEvent[]> {
  const platform = opts.platform ?? process.platform;
  const executor = opts.executor ?? runOsascript;
  const lookBackMinutes = opts.lookBackMinutes ?? DEFAULT_LOOK_BACK_MINUTES;
  return async () => {
    if (platform !== "darwin") return [];
    const result = await executor(SCRIPT, [String(lookBackMinutes)], { timeoutMs: TIMEOUT_MS });
    if (!result.ok) return [];
    return parseNotesAppEvents(result.output);
  };
}
