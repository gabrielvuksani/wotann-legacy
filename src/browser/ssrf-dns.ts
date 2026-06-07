import { lookup as systemLookup } from "node:dns/promises";

import { isInternalHost } from "./allowlist";

/**
 * Resolve a host to its IP addresses. Injectable so tests stay deterministic (no real DNS) and the
 * hot path can be reasoned about in isolation.
 */
export type DnsLookup = (host: string) => Promise<readonly string[]>;

/** The real resolver: every address the host resolves to (A and AAAA records). */
export const systemDnsLookup: DnsLookup = async (host) => {
  const records = await systemLookup(host, { all: true });
  return records.map((r) => r.address);
};

/**
 * Whether a hostname RESOLVES to an internal address - the DNS-rebinding SSRF vector the literal-IP
 * guard cannot catch: an allowlisted host whose DNS record points at loopback, a private range, or the
 * cloud metadata IP. Blocks if ANY resolved address is internal.
 *
 * Cached per host: DNS is the slow path and a host's classification is stable within a session. A
 * resolution failure is treated as NOT internal - the browser would fail the request itself, and a
 * transient DNS error must never block legitimate, already-allowlisted traffic.
 */
export async function resolvesToInternal(
  host: string,
  resolve: DnsLookup,
  cache: Map<string, boolean>,
): Promise<boolean> {
  const cached = cache.get(host);
  if (cached !== undefined) return cached;
  let internal = false;
  try {
    const addresses = await resolve(host);
    internal = addresses.some((address) => isInternalHost(address));
  } catch {
    internal = false; // resolution failed: do not block on our own DNS error
  }
  if (cache.size >= 1024) cache.clear(); // bound the per-session cache
  cache.set(host, internal);
  return internal;
}
