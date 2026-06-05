/**
 * Parse an absolute local date/time the model supplies for a reminder or calendar event into
 * plain wall-clock components. We deliberately keep them as components and never round-trip through
 * a Date/UTC: AppleScript builds its `date` from local components, so passing them straight through
 * means the event lands at exactly the wall-clock time intended, with no timezone drift.
 *
 * We accept only an explicit `YYYY-MM-DD[THH:MM]` (T or a space; optional seconds) and reject
 * relative phrases ("tomorrow at 5pm"): the model knows today's date from the turn context, so it
 * resolves the relative part itself and hands us an unambiguous absolute time. That keeps date
 * handling locale-free and testable instead of guessing at natural language down here.
 */
export interface DateParts {
  readonly year: number;
  readonly month: number; // 1-12
  readonly day: number; // 1-31
  readonly hour: number; // 0-23
  readonly minute: number; // 0-59
}

export type ParsedDateTime = { readonly ok: true; readonly value: DateParts } | { readonly ok: false; readonly error: string };

const PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  const lengths = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return lengths[month - 1] ?? 0;
}

const FORMAT_HELP = "give an explicit local time as YYYY-MM-DD or YYYY-MM-DDTHH:MM (resolve words like 'tomorrow' to a date yourself)";

export function parseLocalDateTime(input: string): ParsedDateTime {
  const match = PATTERN.exec(input.trim());
  if (!match) return { ok: false, error: `Could not read "${input}" as a date - ${FORMAT_HELP}.` };

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // A date with no time defaults to 9am - a sensible hour for a day-of reminder.
  const hour = match[4] === undefined ? 9 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);

  if (year < 1) return { ok: false, error: `Year ${match[1]} is not a real year.` };
  if (month < 1 || month > 12) return { ok: false, error: `Month ${month} is out of range (1-12).` };
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return { ok: false, error: `Day ${day} is out of range for that month (1-${maxDay}).` };
  if (hour > 23) return { ok: false, error: `Hour ${hour} is out of range (0-23).` };
  if (minute > 59) return { ok: false, error: `Minute ${minute} is out of range (0-59).` };

  return { ok: true, value: { year, month, day, hour, minute } };
}

/** The five components as argv strings in year, month, day, hour, minute order - the shape the
 * AppleScript date builder reads (so user data reaches osascript as arguments, never as script text). */
export function toArgvParts(value: DateParts): readonly string[] {
  return [value.year, value.month, value.day, value.hour, value.minute].map((n) => String(n));
}
