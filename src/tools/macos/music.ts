import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";

const MUSIC_ACTIONS = ["play", "pause", "play_pause", "next", "previous"] as const;
type MusicAction = (typeof MUSIC_ACTIONS)[number];

const SCRIPT = `on run argv
set theAction to item 1 of argv
tell application "Music"
if theAction is "play" then
play
else if theAction is "pause" then
pause
else if theAction is "play_pause" then
playpause
else if theAction is "next" then
next track
else if theAction is "previous" then
previous track
end if
try
return name of current track
on error
return ""
end try
end tell
end run`;

/** argv: action. Order MUST match `item N of argv` in SCRIPT. */
export function musicArgv(action: MusicAction): readonly string[] {
  return [action];
}

function label(action: MusicAction): string {
  switch (action) {
    case "play_pause": return "toggle play/pause";
    case "next": return "skip to the next track";
    case "previous": return "go back to the previous track";
    default: return action;
  }
}

export const musicControl = defineTool({
  name: "music_control",
  description:
    "Control the user's Music app: `play`, `pause`, `play_pause`, `next`, or `previous`. It acts on a " +
    "native app, so it asks for confirmation; say what playback action you intend.",
  risk: "caution",
  schema: z.object({ action: z.enum(MUSIC_ACTIONS) }),
  async run(args) {
    const result = await runOsascript(SCRIPT, musicArgv(args.action));
    if (!result.ok) return { ok: false, content: `Could not control Music: ${result.error}` };
    const track = result.output ? ` Current track: ${result.output}.` : "";
    return { ok: true, content: `Told Music to ${label(args.action)}.${track}`, data: { action: args.action } };
  },
});
