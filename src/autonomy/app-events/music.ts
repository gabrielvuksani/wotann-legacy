import { runOsascript, type OsascriptResult } from "../../tools/macos/osascript";
import type { ObservedAppEvent } from "../scheduler";

type Platform = typeof process.platform;

export type MusicEventExecutor = (
  script: string,
  args: readonly string[],
  opts?: { readonly timeoutMs?: number },
) => Promise<OsascriptResult>;

export interface MusicAppEventProducerOptions {
  readonly platform?: Platform;
  readonly executor?: MusicEventExecutor;
}

const SCRIPT = `tell application "Music"
set stateText to (player state as string)
if stateText is "stopped" then return ""
try
set trackId to (persistent ID of current track) as string
on error
set trackId to ""
end try
try
set trackName to (name of current track) as string
on error
set trackName to ""
end try
try
set trackArtist to (artist of current track) as string
on error
set trackArtist to ""
end try
return stateText & tab & trackId & tab & trackName & tab & trackArtist
end tell`;

const TIMEOUT_MS = 8_000;
const MAX_EVENT_CHARS = 200;

function cleanTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 120);
}

function eventId(rawId: string, suffix: string, fallback: string): string {
  const clean = rawId.trim() || fallback;
  return `music:${clean}:${suffix}`;
}

function stateEvent(state: string): string {
  switch (state) {
    case "playing":
      return "Music: track playing";
    case "paused":
      return "Music: playback paused";
    default:
      return `Music: playback ${state}`;
  }
}

function trackEvent(state: string, name: string, artist: string): string | null {
  if (name.length === 0) return null;
  const track = artist.length > 0 ? `${name} by ${artist}` : name;
  const event = (() => {
    if (state === "playing") return `Music: ${track} playing`;
    if (state === "paused") return `Music: ${track} paused`;
    return `Music: ${track} ${state}`;
  })();
  return event.slice(0, MAX_EVENT_CHARS);
}

export function parseMusicAppEvents(output: string): readonly ObservedAppEvent[] {
  const clean = output.trim();
  if (clean.length === 0) return [];
  const [rawState = "", rawId = "", rawName = "", rawArtist = ""] = clean.split("\t");
  const state = cleanTitle(rawState).toLowerCase();
  if (state.length === 0 || state === "stopped") return [];
  const name = cleanTitle(rawName);
  const artist = cleanTitle(rawArtist);
  const fallback = [state, name, artist].filter(Boolean).join(":") || clean;
  const events: ObservedAppEvent[] = [{
    id: eventId(rawId, state, fallback),
    event: stateEvent(state),
  }];
  const specific = trackEvent(state, name, artist);
  if (specific !== null) {
    events.push({
      id: eventId(rawId, `track:${state}`, fallback),
      event: specific,
    });
  }
  return events;
}

export function createMusicAppEventProducer(
  opts: MusicAppEventProducerOptions = {},
): () => Promise<readonly ObservedAppEvent[]> {
  const platform = opts.platform ?? process.platform;
  const executor = opts.executor ?? runOsascript;
  return async () => {
    if (platform !== "darwin") return [];
    const result = await executor(SCRIPT, [], { timeoutMs: TIMEOUT_MS });
    if (!result.ok) return [];
    return parseMusicAppEvents(result.output);
  };
}
