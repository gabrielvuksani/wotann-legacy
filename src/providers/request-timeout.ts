/**
 * A finite ceiling on a single model request, combined with the caller's kill switch. Without this a
 * stalled connection (TCP open, no bytes) would hang the agent forever - the AbortSignal the adapters
 * already pass only fires on a user cancel, never on a silent stall. Closes the last "could hang
 * forever" mode in the turn loop.
 *
 * Two ceilings, because the adapters differ:
 *  - The subscription adapter STREAMS: headers arrive quickly, then deltas flow during the model's
 *    thinking. So it uses CONNECT_TIMEOUT and clears it the moment the response begins, leaving a long
 *    stream bounded by the model and the kill switch, never cut by this timer.
 *  - The API-key adapter is NON-STREAMING: the server holds the connection until the model is done, so
 *    the think time IS the time to first byte. A connect timeout would cut a slow model; it uses the
 *    larger TOTAL_TIMEOUT over the whole request instead.
 */

/** How long to wait for a streaming response to START before treating the connection as stalled. */
export const CONNECT_TIMEOUT_MS = 90_000;

/** A whole-request ceiling for a non-streaming call (the full response, model thinking included). */
export const TOTAL_TIMEOUT_MS = 600_000;

/**
 * A signal that aborts on the caller's kill switch OR after `ms`, plus a `clear` that cancels the timer.
 * Always call `clear` once the request no longer needs the ceiling so no timer dangles (an explicit
 * timer, not `AbortSignal.timeout`, precisely so it can be cleared - the daemon is memory-sensitive).
 * The timeout reason says "connection timeout" so the retry classifier treats it as transient.
 */
export function timeoutSignal(
  signal: AbortSignal | undefined,
  ms: number,
): { readonly signal: AbortSignal; readonly clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(`connection timeout: no response within ${Math.round(ms / 1000)}s`, "TimeoutError"),
    );
  }, ms);
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  return { signal: combined, clear: () => clearTimeout(timer) };
}
