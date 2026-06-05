import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";

// Fixed script, inputs via argv. It composes a DRAFT and opens it (visible:true + activate) - it never
// sends. Sending is the irreversible step, so we leave it to the user: the agent writes the email, the
// person reviews and hits send. That keeps a human on the one action that cannot be undone.
const SCRIPT = `on run argv
set theTo to item 1 of argv
set theSubject to item 2 of argv
set theBody to item 3 of argv
tell application "Mail"
set msg to make new outgoing message with properties {subject:theSubject, content:theBody, visible:true}
tell msg
make new to recipient at end of to recipients with properties {address:theTo}
end tell
activate
end tell
return "ok"
end run`;

/** argv: recipient, subject, body. Order MUST match `item N of argv` in SCRIPT. */
export function mailArgv(to: string, subject: string, body: string): readonly string[] {
  return [to, subject, body];
}

export const draftEmail = defineTool({
  name: "draft_email",
  description:
    "Open a draft email in the user's Mail app for them to review and send. Give `to` (the recipient " +
    "address); optionally a `subject` and `body`. It does NOT send - the user sends it. It still asks " +
    "for confirmation before composing; say who it is to and what it is about.",
  risk: "caution",
  schema: z.object({
    to: z.string().min(1).max(1000),
    subject: z.string().max(2000).optional(),
    body: z.string().max(200_000).optional(),
  }),
  async run(args) {
    if (!args.to.includes("@")) {
      return { ok: false, content: `"${args.to}" is not an email address - give a full address like name@example.com.` };
    }
    const result = await runOsascript(SCRIPT, mailArgv(args.to, args.subject ?? "", args.body ?? ""));
    if (!result.ok) return { ok: false, content: `Could not open the draft: ${result.error}` };
    return {
      ok: true,
      content: `Opened a draft email to ${args.to}${args.subject ? `: ${args.subject}` : ""} for you to review and send.`,
      data: { to: args.to },
    };
  },
});
