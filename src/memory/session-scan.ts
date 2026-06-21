import type { SessionEvent } from "../sessions/types";
import { applyHonestyCorrections } from "../sessions/corrected";

export interface MemoryScanTurn {
  readonly userSeq: number;
  readonly assistantSeq: number;
  readonly userText: string;
  readonly assistantText: string;
}

function textData(event: SessionEvent): string | null {
  if (typeof event.data !== "object" || event.data === null || Array.isArray(event.data)) return null;
  const value = (event.data as Record<string, unknown>)["text"];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * Extract completed user -> assistant turns from a session log. Tool/model events are ignored; incomplete
 * trailing user messages are not scanned because there is no completed assistant response to ground against.
 */
export function memoryScanTurns(events: readonly SessionEvent[]): readonly MemoryScanTurn[] {
  const turns: MemoryScanTurn[] = [];
  let pendingUser: { readonly seq: number; readonly text: string } | null = null;
  // Ground memory on a contradicted turn's HONEST rewrite, never the overclaim the model first produced.
  for (const event of applyHonestyCorrections(events)) {
    if (event.kind === "user_message") {
      const text = textData(event);
      if (text !== null) pendingUser = { seq: event.seq, text };
    } else if (event.kind === "assistant_message" && pendingUser !== null) {
      const text = textData(event);
      if (text !== null) turns.push({
        userSeq: pendingUser.seq,
        assistantSeq: event.seq,
        userText: pendingUser.text,
        assistantText: text,
      });
      pendingUser = null;
    }
  }
  return turns;
}
