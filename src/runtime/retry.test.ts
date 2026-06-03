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
    expect(retriesFor(new ProviderAuthError("token revoked — run codex login"))).toBe(0);
  });

  test("does NOT retry client (4xx) errors — the request itself is the problem", () => {
    expect(retriesFor(new Error("400 Bad Request: unknown model"))).toBe(0);
    expect(retriesFor(new Error("404 Not Found"))).toBe(0);
    expect(retriesFor(new Error("422 Unprocessable Entity"))).toBe(0);
  });

  test("does not retry unrecognised errors", () => {
    expect(retriesFor(new Error("something unexpected"))).toBe(0);
  });
});

describe("runtime/retry backoffMs", () => {
  test("grows exponentially and caps at 5s", () => {
    expect(backoffMs(1)).toBe(500);
    expect(backoffMs(2)).toBe(1000);
    expect(backoffMs(3)).toBe(2000);
    expect(backoffMs(20)).toBe(5000);
  });
});
