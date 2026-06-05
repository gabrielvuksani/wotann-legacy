import { describe, expect, test } from "bun:test";
import { timeoutSignal } from "./request-timeout";
import { retriesFor } from "../runtime/retry";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("providers/request-timeout", () => {
  test("aborts after the timeout when nothing clears it", async () => {
    const { signal } = timeoutSignal(undefined, 5);
    expect(signal.aborted).toBe(false);
    await tick(20);
    expect(signal.aborted).toBe(true);
    expect((signal.reason as Error).name).toBe("TimeoutError");
  });

  test("clear() cancels the timer so it never aborts", async () => {
    const { signal, clear } = timeoutSignal(undefined, 5);
    clear();
    await tick(20);
    expect(signal.aborted).toBe(false);
  });

  test("stays cancellable via the caller's kill switch", () => {
    const controller = new AbortController();
    const { signal } = timeoutSignal(controller.signal, 60_000);
    expect(signal.aborted).toBe(false);
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  test("the caller's abort propagates even after the connect timer is cleared (so a stream stays cancellable)", () => {
    const controller = new AbortController();
    const { signal, clear } = timeoutSignal(controller.signal, 60_000);
    clear(); // headers arrived: connect timer cleared, but the kill switch must still work on the stream
    controller.abort();
    expect(signal.aborted).toBe(true);
  });

  test("the timeout reason is classified as a transient, retryable error", () => {
    // The driver retries on this message, so a stalled connection is retried rather than failing hard.
    expect(retriesFor(new Error("connection timeout: no response within 90s"))).toBeGreaterThan(0);
  });
});
