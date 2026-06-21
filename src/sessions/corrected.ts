import type { Json } from "../shared/json";
import type { SessionEvent } from "./types";

/** The superseding event the driver logs when the verifier returns `contradicted` (carries `{ text }`). */
export const ASSISTANT_MESSAGE_CORRECTED = "assistant_message_corrected";

function correctedText(data: Json): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const text = (data as { text?: unknown }).text;
  return typeof text === "string" ? text : null;
}

/**
 * Project an append-only session log so a contradicted turn's HONEST correction is the authoritative
 * assistant message wherever message text is read back - history replay, thread reload, and memory.
 *
 * The driver logs the model's raw answer as `assistant_message` BEFORE verification runs, so the durable
 * record survives a crash mid-verify and the per-turn event ORDER never changes. When the verifier returns
 * `contradicted`, the driver ALSO logs an `assistant_message_corrected` carrying the honest rewrite. This
 * read-time projection folds each correction back onto the `assistant_message` it supersedes (replacing
 * that message's text, keeping its seq) and drops the now-redundant correction event, so every durable
 * consumer serves ONE honest assistant message instead of the overclaim plus a trailing fix-up.
 *
 * The on-disk log is never rewritten - only this read view changes - so the full trust trail (the original
 * overclaim, the verdict, the correction) stays auditable through the raw log. A log with NO correction
 * passes through with identical content, so the non-contradicted path is byte-for-byte unchanged.
 */
export function applyHonestyCorrections(events: readonly SessionEvent[]): SessionEvent[] {
  // Fast path: nothing to supersede, so the projection equals the raw log.
  if (!events.some((event) => event.kind === ASSISTANT_MESSAGE_CORRECTED)) return [...events];
  const output: SessionEvent[] = [];
  for (const event of events) {
    if (event.kind !== ASSISTANT_MESSAGE_CORRECTED) {
      output.push(event);
      continue;
    }
    const text = correctedText(event.data);
    // The correction always trails the assistant_message it supersedes, within the same turn. Walk back
    // over what we have emitted and replace that message's text; stop at the turn boundary (the
    // user_message) so a correction can never reach into an earlier turn's answer. The correction event
    // itself is dropped, so consumers see one honest message rather than the overclaim plus a fix-up.
    for (let i = output.length - 1; i >= 0; i--) {
      const prior = output[i]!;
      if (prior.kind === "user_message") break;
      if (prior.kind === "assistant_message") {
        if (text !== null) {
          output[i] = { ...prior, data: { ...(prior.data as Record<string, Json>), text } };
        }
        break;
      }
    }
  }
  return output;
}
