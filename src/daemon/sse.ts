/**
 * Server-Sent Events helpers. `sseFrame` is the pure wire encoder (unit-tested);
 * `sseResponse` wraps it in a streaming `text/event-stream` Response for the daemon's
 * `GET /events` channel. SSE (not WebSocket) because the channel is one-directional
 * server->client - the client talks back over ordinary `POST /rpc` - and it rides plain
 * HTTP with no upgrade handshake, which keeps the loopback + token + Host/Origin gate
 * unchanged.
 */

/** Encode one SSE frame: a named event carrying a JSON payload, blank-line terminated. */
export function sseFrame(event: string, data: unknown): string {
  // JSON.stringify never emits a raw newline, so the payload is always a single `data:` line.
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** A live SSE connection: push named events, then end it. */
export interface SseSink {
  send(event: string, data: unknown): void;
  close(): void;
}

/**
 * Build a streaming `text/event-stream` Response. `onOpen` receives a sink to push events
 * on, plus an `onClose` registrar so the caller can clean up (e.g. unsubscribe) when the
 * client disconnects and the underlying stream is cancelled.
 */
// How often to send a heartbeat comment so the connection never goes idle. Must be well under any
// server idle timeout. A turn can be silent far longer than that (the model thinking, the verify pass
// between deltas), so without this the stream would be cut mid-turn and the client would see a hang.
const HEARTBEAT_MS = 15_000;

export function sseResponse(onOpen: (sink: SseSink, onClose: (fn: () => void) => void) => void): Response {
  const encoder = new TextEncoder();
  let closers: Array<() => void> = [];
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stopHeartbeat = (): void => {
    if (heartbeat !== undefined) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sink: SseSink = {
        send(event, data) {
          try {
            controller.enqueue(encoder.encode(sseFrame(event, data)));
          } catch {
            /* stream already closed - drop the event */
          }
        },
        close() {
          stopHeartbeat();
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        },
      };
      // A comment line (ignored by the client) on a fixed interval keeps a slow turn's connection from
      // going idle and being cut, so the turn never appears to hang while the model is thinking.
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
        } catch {
          stopHeartbeat(); // stream gone - stop pinging it
        }
      }, HEARTBEAT_MS);
      onOpen(sink, (fn) => closers.push(fn));
    },
    cancel() {
      stopHeartbeat();
      for (const fn of closers) fn(); // client disconnected - run registered cleanups
      closers = [];
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}
