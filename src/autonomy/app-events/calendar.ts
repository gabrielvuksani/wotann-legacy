import { runOsascript, type OsascriptResult } from "../../tools/macos/osascript";
import type { ObservedAppEvent } from "../scheduler";

type Platform = typeof process.platform;

export type CalendarEventExecutor = (
  script: string,
  args: readonly string[],
  opts?: { readonly timeoutMs?: number },
) => Promise<OsascriptResult>;

export interface CalendarAppEventProducerOptions {
  readonly platform?: Platform;
  readonly lookAheadMinutes?: number;
  readonly executor?: CalendarEventExecutor;
}

const SCRIPT = `on run argv
set startDate to my buildDate(item 1 of argv, item 2 of argv, item 3 of argv, item 4 of argv, item 5 of argv)
set endDate to my buildDate(item 6 of argv, item 7 of argv, item 8 of argv, item 9 of argv, item 10 of argv)
set AppleScript's text item delimiters to linefeed
set rows to {}
tell application "Calendar"
repeat with theCal in calendars
repeat with theEvent in (every event of theCal whose start date is greater than or equal to startDate and start date is less than or equal to endDate)
set eventId to (id of theEvent) as string
set eventTitle to (summary of theEvent) as string
set end of rows to eventId & tab & eventTitle
end repeat
end repeat
end tell
return rows as text
end run

on buildDate(y, m, d, h, mi)
set dt to current date
set day of dt to 1
set year of dt to (y as integer)
set month of dt to (m as integer)
set day of dt to (d as integer)
set hours of dt to (h as integer)
set minutes of dt to (mi as integer)
set seconds of dt to 0
return dt
end buildDate`;

const DEFAULT_LOOK_AHEAD_MINUTES = 15;
const TIMEOUT_MS = 8_000;

function dateArgs(date: Date): readonly string[] {
  return [
    String(date.getFullYear()),
    String(date.getMonth() + 1),
    String(date.getDate()),
    String(date.getHours()),
    String(date.getMinutes()),
  ];
}

// One scheduler interval of backward margin: a start time that slips between ticks (sleep, a
// long goal run holding the loop) is still observed; the event-id dedup absorbs the overlap.
const LOOK_BACK_MINUTES = 15;

function calendarWindowArgs(now: Date, lookAheadMinutes: number): readonly string[] {
  const start = new Date(now.getTime() - LOOK_BACK_MINUTES * 60_000);
  const end = new Date(now.getTime() + lookAheadMinutes * 60_000);
  return [...dateArgs(start), ...dateArgs(end)];
}

function eventId(rawId: string, suffix: string, fallback: string): string {
  const clean = rawId.trim() || fallback;
  return `calendar:${clean}:${suffix}`;
}

export function parseCalendarAppEvents(output: string): readonly ObservedAppEvent[] {
  const events: ObservedAppEvent[] = [];
  const seen = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const clean = line.trim();
    if (clean.length === 0) continue;
    const [rawId = "", rawTitle = ""] = clean.split("\t");
    const title = rawTitle.replace(/\s+/g, " ").trim();
    const generic: ObservedAppEvent = {
      id: eventId(rawId, "meeting", title || clean),
      event: "Calendar: meeting starts",
    };
    for (const event of [
      generic,
      ...(title.length > 0 && title.toLowerCase() !== "meeting"
        ? [{ id: eventId(rawId, "title", title), event: `Calendar: ${title.slice(0, 120)} starts` }]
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

export function createCalendarAppEventProducer(
  opts: CalendarAppEventProducerOptions = {},
): (now: Date) => Promise<readonly ObservedAppEvent[]> {
  const platform = opts.platform ?? process.platform;
  const executor = opts.executor ?? runOsascript;
  const lookAheadMinutes = opts.lookAheadMinutes ?? DEFAULT_LOOK_AHEAD_MINUTES;
  return async (now: Date) => {
    if (platform !== "darwin") return [];
    const result = await executor(SCRIPT, calendarWindowArgs(now, lookAheadMinutes), { timeoutMs: TIMEOUT_MS });
    if (!result.ok) return [];
    return parseCalendarAppEvents(result.output);
  };
}
