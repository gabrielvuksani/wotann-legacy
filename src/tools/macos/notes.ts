import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";

// Notes stores a note's body as HTML. Render arbitrary text faithfully: escape the markup characters
// so they show literally (not as tags), and turn newlines into line breaks. Pure + testable.
export function textToNoteHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");
}

const SCRIPT = `on run argv
set theTitle to item 1 of argv
set theBody to item 2 of argv
tell application "Notes"
if theTitle is "" then
make new note with properties {body:theBody}
else
make new note with properties {name:theTitle, body:theBody}
end if
end tell
return "ok"
end run`;

/** argv: title then the HTML body. Order MUST match `item N of argv` in SCRIPT. */
export function noteArgv(title: string, htmlBody: string): readonly string[] {
  return [title, htmlBody];
}

export const createNote = defineTool({
  name: "create_note",
  description:
    "Make a note in the user's Notes app. Give the `body` text; optionally a `title` (otherwise Notes " +
    "uses the first line). It creates real content the user keeps, so it asks for confirmation; say " +
    "what you intend to note.",
  risk: "caution",
  schema: z.object({
    body: z.string().min(1).max(100_000),
    title: z.string().max(1000).optional(),
  }),
  async run(args) {
    const result = await runOsascript(SCRIPT, noteArgv(args.title ?? "", textToNoteHtml(args.body)));
    if (!result.ok) return { ok: false, content: `Could not make the note: ${result.error}` };
    const label = args.title ?? args.body.split("\n")[0] ?? "note";
    return { ok: true, content: `Made a note: ${label}.`, data: { title: args.title ?? null } };
  },
});
