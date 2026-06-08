import { runOsascript, type OsascriptResult } from "../../tools/macos/osascript";
import type { ObservedAppEvent } from "../scheduler";

type Platform = typeof process.platform;

export type MailEventExecutor = (
  script: string,
  args: readonly string[],
  opts?: { readonly timeoutMs?: number },
) => Promise<OsascriptResult>;

export interface MailAppEventProducerOptions {
  readonly platform?: Platform;
  readonly lookBackMinutes?: number;
  readonly executor?: MailEventExecutor;
}

const SCRIPT = `on run argv
set minutesBack to (item 1 of argv) as integer
set cutoffDate to (current date) - (minutesBack * minutes)
set AppleScript's text item delimiters to linefeed
set rows to {}
tell application "Mail"
repeat with theMessage in (messages of inbox whose read status is false and date received is greater than or equal to cutoffDate)
set messageId to (message id of theMessage) as string
set messageSender to (sender of theMessage) as string
set messageSubject to (subject of theMessage) as string
set end of rows to messageId & tab & messageSender & tab & messageSubject
end repeat
end tell
return rows as text
end run`;

const DEFAULT_LOOK_BACK_MINUTES = 30;
const TIMEOUT_MS = 8_000;

function eventId(rawId: string, suffix: string, fallback: string): string {
  const clean = rawId.trim() || fallback;
  return `mail:${clean}:${suffix}`;
}

function cleanTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 120);
}

export function parseMailAppEvents(output: string): readonly ObservedAppEvent[] {
  const events: ObservedAppEvent[] = [];
  const seen = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const clean = line.trim();
    if (clean.length === 0) continue;
    const [rawId = "", rawSender = "", rawSubject = ""] = clean.split("\t");
    const sender = cleanTitle(rawSender);
    const subject = cleanTitle(rawSubject);
    const generic: ObservedAppEvent = {
      id: eventId(rawId, "unread", subject || sender || clean),
      event: "Mail: unread message",
    };
    for (const event of [
      generic,
      ...(sender.length > 0 ? [{ id: eventId(rawId, "sender", sender), event: `Mail: ${sender} unread` }] : []),
    ]) {
      const key = `${event.id}:${event.event}`;
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(event);
    }
  }
  return events;
}

export function createMailAppEventProducer(
  opts: MailAppEventProducerOptions = {},
): (now: Date) => Promise<readonly ObservedAppEvent[]> {
  const platform = opts.platform ?? process.platform;
  const executor = opts.executor ?? runOsascript;
  const lookBackMinutes = opts.lookBackMinutes ?? DEFAULT_LOOK_BACK_MINUTES;
  return async () => {
    if (platform !== "darwin") return [];
    const result = await executor(SCRIPT, [String(lookBackMinutes)], { timeoutMs: TIMEOUT_MS });
    if (!result.ok) return [];
    return parseMailAppEvents(result.output);
  };
}
