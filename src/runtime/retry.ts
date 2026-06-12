import { ProviderAuthError } from "../providers/errors";

/**
 * How many times to retry a failed model call, decided by the error class. Transient
 * server and network errors are worth retrying (the same request may well succeed);
 * auth and client (4xx) errors are not - the request itself is the problem, so
 * retrying only wastes time and tokens. Returns 0 to give up immediately.
 *
 * The counts vary by class on purpose ("once to three times depending on the error"):
 * overloaded servers and rate limits get the most patience; flaky transport gets less.
 */
export function retriesFor(err: unknown): number {
  if (err instanceof ProviderAuthError) return 0; // re-login won't come from a blind retry

  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();

  // Transient server errors - the server is up but momentarily unhappy. Most patience.
  if (
    /\b(502|503|504)\b/.test(msg) ||
    msg.includes("upstream connect") ||
    msg.includes("service unavailable") ||
    msg.includes("bad gateway") ||
    msg.includes("gateway timeout") ||
    msg.includes("overloaded")
  ) {
    return 3;
  }

  // Rate limiting - back off and try again.
  if (/\b429\b/.test(msg) || msg.includes("rate limit") || msg.includes("too many requests")) {
    return 3;
  }

  // Network / transport flakiness - worth a couple of tries.
  if (
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("connection reset") ||
    msg.includes("connection timeout") ||
    msg.includes("socket hang up") ||
    msg.includes("fetch failed") ||
    msg.includes("network") ||
    msg.includes("timeout")
  ) {
    return 2;
  }

  // Other 5xx / generic server fault.
  if (/\b5\d\d\b/.test(msg) || msg.includes("internal server error")) return 2;

  // 4xx, validation, and anything we don't recognise: retrying won't help.
  return 0;
}

// A provider-stated reset is worth waiting out, but only up to a point - a "resets in an hour"
// should fail the turn honestly and immediately rather than hang it or burn blind retries.
export const MAX_RESET_WAIT_MS = 20_000;

/**
 * Backoff before retry attempt N (1-based): 500ms, 1s, 2s, ... capped at 5s, with light jitter
 * so concurrent turns don't retry in lockstep. When the provider said when its limit resets
 * (429 payloads carry `resets_in_seconds`/`retry_after`), honor that instead - bounded.
 */
export function backoffMs(attempt: number, resetSeconds?: number): number {
  if (resetSeconds !== undefined && Number.isFinite(resetSeconds) && resetSeconds > 0) {
    return Math.min(Math.ceil(resetSeconds * 1000), MAX_RESET_WAIT_MS);
  }
  const base = Math.min(500 * 2 ** (attempt - 1), 5000);
  return Math.round(base * (0.85 + Math.random() * 0.3));
}
