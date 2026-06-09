import { expect, test } from "bun:test";
import { browseBlockedRequests } from "./perception-tools";
import type { BrowserSession } from "./session";

const browser = {
  blockedRequests() {
    return [
      { host: "tracker.test", url: "https://tracker.test/pixel", count: 2, scheme: "https", reason: "off_allowlist", lastSeenAt: "2026-06-09T02:00:00.000Z" },
      { host: "tracker.test", url: "https://tracker.test/beacon", count: 1, scheme: "https", reason: "off_allowlist", lastSeenAt: "2026-06-09T02:01:00.000Z" },
      { host: "10.0.0.2", url: "http://10.0.0.2/private", count: 1, scheme: "http", reason: "internal_target", lastSeenAt: "2026-06-09T02:02:00.000Z" },
    ];
  },
} as unknown as BrowserSession;

test("browse_blocked_requests aggregates blocked domains with reasons", async () => {
  const res = await browseBlockedRequests.invoke({}, { root: "/", browser });
  expect(res.ok).toBe(true);
  for (const text of ["tracker.test", "3 blocked requests across 2 URLs", "off allowlist", "internal/private target"]) {
    expect(res.content).toContain(text);
  }
  const data = res.data as { hosts: Array<Record<string, unknown>>; blocked: Array<Record<string, unknown>> };
  expect(data.hosts[0]).toMatchObject({ host: "tracker.test", count: 3, urlCount: 2, latestUrl: "https://tracker.test/beacon" });
  expect(data.hosts[1]).toMatchObject({ host: "10.0.0.2", reasons: ["internal/private target"] });
  expect(data.blocked[0]).toMatchObject({ host: "tracker.test", url: "https://tracker.test/pixel", reason: "off_allowlist" });
});
