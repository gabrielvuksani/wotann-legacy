import type { Json } from "../shared/json";

/**
 * The `text` field of a log entry's payload, when the payload is a plain object carrying a
 * string text (user_message / assistant_message). Null for anything else. Shared by the
 * conversation replay and the session summary, which both read message text from the log.
 */
export function eventText(data: Json): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const text = (data as { text?: unknown }).text;
  return typeof text === "string" ? text : null;
}
