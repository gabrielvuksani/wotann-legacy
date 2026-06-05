import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";
import { parseLocalDateTime, toArgvParts, type DateParts } from "./datetime";

// Fixed script, inputs via argv. With no explicit end it defaults to one hour after the start. With no
// named calendar it uses the first writable calendar and returns its name, so the agent can say where
// the event landed. `day of dt` set to 1 first avoids month-overflow when building a date.
const SCRIPT = `on run argv
set theTitle to item 1 of argv
set startDate to my buildDate(item 2 of argv, item 3 of argv, item 4 of argv, item 5 of argv, item 6 of argv)
if (item 7 of argv) is "1" then
set endDate to my buildDate(item 8 of argv, item 9 of argv, item 10 of argv, item 11 of argv, item 12 of argv)
else
set endDate to startDate + (60 * 60)
end if
set theNotes to item 13 of argv
set theCalName to item 14 of argv
tell application "Calendar"
if theCalName is "" then
set theCal to item 1 of (every calendar whose writable is true)
else
set theCal to calendar theCalName
end if
tell theCal
make new event with properties {summary:theTitle, start date:startDate, end date:endDate, description:theNotes}
end tell
return (name of theCal)
end tell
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

const ZERO_DATE = ["0", "0", "0", "0", "0"] as const;

/** Marshal args into the script's argv: title, start components, an end flag + end components (zeros
 * when defaulting to +1h), notes, calendar name. Order MUST match `item N of argv` in SCRIPT. */
export function calendarArgv(
  title: string,
  start: DateParts,
  end: DateParts | undefined,
  notes: string,
  calendar: string,
): readonly string[] {
  const endParts = end ? ["1", ...toArgvParts(end)] : ["0", ...ZERO_DATE];
  return [title, ...toArgvParts(start), ...endParts, notes, calendar];
}

export const addCalendarEvent = defineTool({
  name: "add_calendar_event",
  description:
    "Add an event to the user's Calendar. Give a `title` and a `start` as an explicit local date-time " +
    "(YYYY-MM-DDTHH:MM - resolve 'tomorrow'/'3pm' to an explicit time yourself); optionally an `end` " +
    "(defaults to one hour later), `notes`, and a `calendar` name (defaults to the first writable one). " +
    "It acts on the user's real calendar, so it asks for confirmation; say what you intend to add.",
  risk: "caution",
  schema: z.object({
    title: z.string().min(1).max(1000),
    start: z.string().min(1).max(40),
    end: z.string().max(40).optional(),
    notes: z.string().max(10_000).optional(),
    calendar: z.string().max(500).optional(),
  }),
  async run(args) {
    const start = parseLocalDateTime(args.start);
    if (!start.ok) return { ok: false, content: `Start time: ${start.error}` };
    let end: DateParts | undefined;
    if (args.end !== undefined && args.end.trim() !== "") {
      const parsed = parseLocalDateTime(args.end);
      if (!parsed.ok) return { ok: false, content: `End time: ${parsed.error}` };
      end = parsed.value;
    }
    const result = await runOsascript(
      SCRIPT,
      calendarArgv(args.title, start.value, end, args.notes ?? "", args.calendar ?? ""),
    );
    if (!result.ok) return { ok: false, content: `Could not add the event: ${result.error}` };
    return {
      ok: true,
      content: `Added a calendar event: ${args.title} on ${args.start}${result.output ? ` (in ${result.output})` : ""}.`,
      data: { title: args.title, calendar: result.output },
    };
  },
});
