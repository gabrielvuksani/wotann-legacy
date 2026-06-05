import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";
import { parseLocalDateTime, toArgvParts, type DateParts } from "./datetime";

// A fixed script: it reads its inputs from argv (never spliced into the source), so a reminder's text
// can be anything without risk. `day of dt` is set to 1 before the month to dodge the classic overflow
// (e.g. today is the 31st, set month to a 30-day month). remind-me-date is what actually alerts you.
const SCRIPT = `on run argv
set theText to item 1 of argv
set theNotes to item 2 of argv
set hasDue to item 3 of argv
tell application "Reminders"
if hasDue is "1" then
set d to my buildDate(item 4 of argv, item 5 of argv, item 6 of argv, item 7 of argv, item 8 of argv)
make new reminder with properties {name:theText, body:theNotes, remind me date:d, due date:d}
else
make new reminder with properties {name:theText, body:theNotes}
end if
end tell
return "ok"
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

/** Marshal the validated args into the script's argv slots: text, notes, a due flag, then five date
 * components (zeros when there is no due date). Order MUST match `item N of argv` in SCRIPT. */
export function reminderArgv(text: string, notes: string, due?: DateParts): readonly string[] {
  if (due) return [text, notes, "1", ...toArgvParts(due)];
  return [text, notes, "0", "0", "0", "0", "0", "0"];
}

export const addReminder = defineTool({
  name: "add_reminder",
  description:
    "Add a reminder to the user's Reminders app. Give the reminder `text`; optionally `notes` and a " +
    "`due` time as an explicit local date (YYYY-MM-DD or YYYY-MM-DDTHH:MM - resolve 'tomorrow' to a date " +
    "yourself). It acts on the user's real data, so it asks for confirmation; say what you intend to add.",
  risk: "caution",
  schema: z.object({
    text: z.string().min(1).max(1000),
    notes: z.string().max(10_000).optional(),
    due: z.string().max(40).optional(),
  }),
  async run(args) {
    let due: DateParts | undefined;
    if (args.due !== undefined && args.due.trim() !== "") {
      const parsed = parseLocalDateTime(args.due);
      if (!parsed.ok) return { ok: false, content: parsed.error };
      due = parsed.value;
    }
    const result = await runOsascript(SCRIPT, reminderArgv(args.text, args.notes ?? "", due));
    if (!result.ok) return { ok: false, content: `Could not add the reminder: ${result.error}` };
    const when = due ? ` (due ${args.due})` : "";
    return { ok: true, content: `Added a reminder: ${args.text}${when}.`, data: { text: args.text } };
  },
});
