import type { Json } from "../shared/json";

/** One decoded Server-Sent Events frame from the daemon's `/events` channel. */
export interface SseFrame {
  readonly event: string;
  readonly data: Json;
}

/**
 * Pure SSE decoder - the inverse of `daemon/sse.ts`'s `sseFrame`. Splits an accumulated buffer
 * into complete frames (each delimited by a blank line) plus the leftover partial, so a reader can
 * feed it `rest + nextChunk` on every chunk and never split a frame across reads.
 */
export function parseSse(buffer: string): { frames: SseFrame[]; rest: string } {
  const frames: SseFrame[] = [];
  let rest = buffer;
  for (let sep = rest.indexOf("\n\n"); sep !== -1; sep = rest.indexOf("\n\n")) {
    const raw = rest.slice(0, sep);
    rest = rest.slice(sep + 2);
    if (raw.length === 0) continue;
    let event = "message";
    let data = "";
    let sawField = false;
    for (const line of raw.split("\n")) {
      if (line.startsWith("event: ")) {
        event = line.slice("event: ".length);
        sawField = true;
      } else if (line.startsWith("data: ")) {
        data = line.slice("data: ".length);
        sawField = true;
      }
    }
    if (!sawField) continue; // comment-only block, like the `: keep-alive` heartbeat
    frames.push({ event, data: (data ? JSON.parse(data) : {}) as Json });
  }
  return { frames, rest };
}

/** A thin client over the daemon: the same surface a phone/desktop app will speak. */
export interface DaemonClient {
  /** Start a turn; the reply + events arrive on the channel, not here. */
  send(sessionId: string, text: string): Promise<{ turnId?: string; accepted?: boolean; queued?: boolean; reason?: string }>;
  /** Answer a pending consent request. */
  approve(callId: string, approved: boolean): Promise<void>;
  /** Answer a question the agent asked mid-turn. */
  answer(callId: string, answer: string): Promise<void>;
  /** Stop the session's active turn. */
  cancel(sessionId: string): Promise<void>;
  /** Open the session's event channel; call `onFrame` per event until `signal` aborts or it ends.
   * `sinceSeq` (a reconnect) asks the daemon to first replay the frames missed after that seq, so a
   * client that tracks the latest `data.seq` it saw can resume without a gap. */
  watch(sessionId: string, onFrame: (f: SseFrame) => void | Promise<void>, signal: AbortSignal, sinceSeq?: number): Promise<void>;
}

export function createDaemonClient(baseUrl: string, token: string): DaemonClient {
  const auth = { authorization: `Bearer ${token}` };

  const rpc = async (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const res = await fetch(`${baseUrl}/rpc`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ method, params }),
    });
    const body = (await res.json()) as {
      ok?: boolean;
      result?: Record<string, unknown>;
      error?: { message?: string };
    };
    if (!body.ok) throw new Error(body.error?.message ?? `rpc ${method} failed`);
    return body.result ?? {};
  };

  return {
    async send(sessionId, text) {
      return (await rpc("chat.send", { sessionId, text })) as { turnId?: string; accepted?: boolean; queued?: boolean; reason?: string };
    },
    async approve(callId, approved) {
      await rpc("chat.approve", { callId, decision: approved ? "approve" : "deny" });
    },
    async answer(callId, answer) {
      await rpc("chat.answer", { callId, answer });
    },
    async cancel(sessionId) {
      await rpc("chat.cancel", { sessionId });
    },
    async watch(sessionId, onFrame, signal, sinceSeq) {
      const resume = sinceSeq !== undefined ? `&last_seq=${encodeURIComponent(String(sinceSeq))}` : "";
      const res = await fetch(`${baseUrl}/events?session=${encodeURIComponent(sessionId)}${resume}`, { headers: auth, signal });
      if (!res.ok || !res.body) throw new Error(`could not open the event channel (status ${res.status})`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const parsed = parseSse(buf);
          buf = parsed.rest;
          for (const frame of parsed.frames) await onFrame(frame);
        }
      } catch (err) {
        if (!signal.aborted) throw err; // a real failure, not our own close
      }
    },
  };
}
