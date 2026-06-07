import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";

const SCRIPT = `on run argv
set theTitle to item 1 of argv
set theBody to item 2 of argv
set theSubtitle to item 3 of argv
if theSubtitle is "" then
display notification theBody with title theTitle
else
display notification theBody with title theTitle subtitle theSubtitle
end if
return "ok"
end run`;

/** argv: title, body, subtitle. Order MUST match `item N of argv` in SCRIPT. */
export function notificationArgv(title: string, body: string, subtitle: string): readonly string[] {
  return [title, body, subtitle];
}

export const showNotification = defineTool({
  name: "show_notification",
  description:
    "Show a native Mac notification with a short `title`, optional `body`, and optional `subtitle`. " +
    "Use it to alert the user when something is ready. It is visible outside the app, so it asks first.",
  risk: "caution",
  schema: z.object({
    title: z.string().min(1).max(120),
    body: z.string().max(1000).optional(),
    subtitle: z.string().max(120).optional(),
  }),
  async run(args) {
    const result = await runOsascript(SCRIPT, notificationArgv(args.title, args.body ?? "", args.subtitle ?? ""));
    if (!result.ok) return { ok: false, content: `Could not show the notification: ${result.error}` };
    return { ok: true, content: `Showed a notification: ${args.title}.`, data: { title: args.title } };
  },
});
