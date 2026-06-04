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
export function sseResponse(onOpen: (sink: SseSink, onClose: (fn: () => void) => void) => void): Response {
  const encoder = new TextEncoder();
  let closers: Array<() => void> = [];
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
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        },
      };
      onOpen(sink, (fn) => closers.push(fn));
    },
    cancel() {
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
