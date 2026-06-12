import { test, expect, describe } from "bun:test";

import { retriesFor, backoffMs } from "./retry";
import { ProviderAuthError } from "../providers/errors";

describe("runtime/retry retriesFor", () => {
  test("retries transient server errors the most (the 503 we actually hit)", () => {
    expect(retriesFor(new Error("subscription request failed: 503 Service Unavailable upstream connect error"))).toBe(3);
    expect(retriesFor(new Error("502 Bad Gateway"))).toBe(3);
    expect(retriesFor(new Error("model overloaded, try again"))).toBe(3);
  });

  test("retries rate limits", () => {
    expect(retriesFor(new Error("429 Too Many Requests"))).toBe(3);
    expect(retriesFor(new Error("rate limit exceeded"))).toBe(3);
  });

  test("retries network/transport flakiness a couple of times", () => {
    expect(retriesFor(new Error("fetch failed: ECONNRESET"))).toBe(2);
    expect(retriesFor(new Error("connection timeout"))).toBe(2);
    expect(retriesFor(new Error("socket hang up"))).toBe(2);
  });

  test("does NOT retry auth errors (a retry can't fix a revoked token)", () => {
    expect(retriesFor(new ProviderAuthError("token revoked - run codex login"))).toBe(0);
  });

  test("does NOT retry client (4xx) errors - the request itself is the problem", () => {
    expect(retriesFor(new Error("400 Bad Request: unknown model"))).toBe(0);
    expect(retriesFor(new Error("404 Not Found"))).toBe(0);
    expect(retriesFor(new Error("422 Unprocessable Entity"))).toBe(0);
  });

  test("does not retry unrecognised errors", () => {
    expect(retriesFor(new Error("something unexpected"))).toBe(0);
  });
});

describe("runtime/retry backoffMs", () => {
  test("grows exponentially with light jitter and caps near 5s", () => {
    const within = (value: number, base: number): boolean => value >= base * 0.85 && value <= base * 1.15;
    expect(within(backoffMs(1), 500)).toBe(true);
    expect(within(backoffMs(2), 1000)).toBe(true);
    expect(within(backoffMs(3), 2000)).toBe(true);
    expect(within(backoffMs(20), 5000)).toBe(true);
  });

  test("honors a provider-stated reset, bounded so a long reset fails honestly instead of hanging", () => {
    expect(backoffMs(1, 12)).toBe(12_000);
    expect(backoffMs(3, 2)).toBe(2_000);
    expect(backoffMs(1, 7200)).toBe(20_000);
    expect(backoffMs(2, 0)).toBeGreaterThanOrEqual(850); // zero/invalid resets fall back to backoff
  });
});
