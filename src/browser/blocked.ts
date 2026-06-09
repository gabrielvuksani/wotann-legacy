import { isInternalHost } from "./allowlist";
import type { BlockedRequest } from "./session-types";

export function recordBlockedRequest(
  blocked: Map<string, BlockedRequest>,
  url: string,
  overrideReason?: BlockedRequest["reason"],
): void {
  const details = blockedReason(url);
  const reason: NonNullable<BlockedRequest["reason"]> = overrideReason ?? details.reason;
  const key = `${details.host}\n${reason}\n${url}`;
  const existing = blocked.get(key);
  if (existing !== undefined) {
    blocked.set(key, { ...existing, count: existing.count + 1, lastSeenAt: new Date().toISOString() });
    return;
  }
  blocked.set(key, {
    host: details.host,
    url,
    count: 1,
    scheme: details.scheme,
    reason,
    lastSeenAt: new Date().toISOString(),
  });
  while (blocked.size > 50) {
    const first = blocked.keys().next().value;
    if (first === undefined) break;
    blocked.delete(first);
  }
}

export function blockedRequestsList(blocked: ReadonlyMap<string, BlockedRequest>): readonly BlockedRequest[] {
  return [...blocked.values()].map((b) => ({ ...b }));
}

function blockedReason(url: string): {
  readonly host: string;
  readonly scheme: string;
  readonly reason: NonNullable<BlockedRequest["reason"]>;
} {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase() || "(local)";
    const scheme = parsed.protocol.replace(/:$/, "") || "(none)";
    if (isInternalHost(host)) return { host, scheme, reason: "internal_target" };
    if (["http", "https", "ws", "wss"].includes(scheme)) return { host, scheme, reason: "off_allowlist" };
    return { host, scheme, reason: "unsupported_scheme" };
  } catch {
    return { host: "(invalid)", scheme: "(invalid)", reason: "invalid_url" };
  }
}
