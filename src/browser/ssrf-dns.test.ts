import { test, expect, describe } from "bun:test";

import { resolvesToInternal, type DnsLookup } from "./ssrf-dns";

// A deterministic stub resolver: maps host -> addresses, so the DNS-rebinding logic is tested without
// touching the real network.
const stub = (map: Record<string, readonly string[]>): DnsLookup => async (host) => map[host] ?? [];

describe("browser/ssrf-dns (DNS-rebinding guard)", () => {
  test("blocks a hostname that resolves to loopback", async () => {
    const cache = new Map<string, boolean>();
    expect(await resolvesToInternal("rebind.evil.test", stub({ "rebind.evil.test": ["127.0.0.1"] }), cache)).toBe(true);
  });

  test("blocks a hostname that resolves to the cloud metadata IP", async () => {
    const cache = new Map<string, boolean>();
    expect(await resolvesToInternal("x.test", stub({ "x.test": ["169.254.169.254"] }), cache)).toBe(true);
  });

  test("blocks if ANY resolved address is internal (mixed public + private answer)", async () => {
    const cache = new Map<string, boolean>();
    expect(await resolvesToInternal("x.test", stub({ "x.test": ["93.184.216.34", "10.0.0.5"] }), cache)).toBe(true);
  });

  test("blocks an IPv6 ULA resolution", async () => {
    const cache = new Map<string, boolean>();
    expect(await resolvesToInternal("x.test", stub({ "x.test": ["fd00::1"] }), cache)).toBe(true);
  });

  test("allows a hostname that resolves only to public addresses", async () => {
    const cache = new Map<string, boolean>();
    expect(await resolvesToInternal("example.com", stub({ "example.com": ["93.184.216.34"] }), cache)).toBe(false);
  });

  test("does NOT block when resolution fails (the browser handles a dead host)", async () => {
    const cache = new Map<string, boolean>();
    const failing: DnsLookup = async () => {
      throw new Error("ENOTFOUND");
    };
    expect(await resolvesToInternal("nope.test", failing, cache)).toBe(false);
  });

  test("caches the classification - resolves a host only once", async () => {
    const cache = new Map<string, boolean>();
    let calls = 0;
    const counting: DnsLookup = async (h) => {
      calls += 1;
      return h === "int.test" ? ["10.0.0.1"] : ["8.8.8.8"];
    };
    expect(await resolvesToInternal("int.test", counting, cache)).toBe(true);
    expect(await resolvesToInternal("int.test", counting, cache)).toBe(true);
    expect(calls).toBe(1); // the second call is served from the cache
  });

  test("never caches a failure - an induced SERVFAIL cannot pin a not-internal verdict", async () => {
    const cache = new Map<string, boolean>();
    let calls = 0;
    const flaky: DnsLookup = async () => {
      calls += 1;
      if (calls === 1) throw new Error("SERVFAIL");
      return ["127.0.0.1"]; // the host rebinds to loopback after the induced failure
    };
    expect(await resolvesToInternal("rebind.test", flaky, cache)).toBe(false);
    expect(cache.has("rebind.test")).toBe(false); // the failure verdict was not cached
    expect(await resolvesToInternal("rebind.test", flaky, cache)).toBe(true); // re-resolved and blocked
    expect(calls).toBe(2);
  });
});
