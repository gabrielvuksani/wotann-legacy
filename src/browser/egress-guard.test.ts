import { test, expect, describe } from "bun:test";

import { egressGuardScript } from "./egress-guard";

describe("browser/egress-guard", () => {
  test("embeds the normalized allowlist (lowercased, trimmed, empties dropped)", () => {
    expect(egressGuardScript(["  Example.COM ", "", "wikipedia.org"])).toContain('["example.com","wikipedia.org"]');
  });

  test("guards WebSocket and disables WebRTC (incl. vendor-prefixed)", () => {
    const script = egressGuardScript(["example.com"]);
    expect(script).toContain("window.WebSocket");
    expect(script).toContain("blocked by agent egress policy");
    expect(script).toContain("WebRTC disabled by agent egress policy");
    expect(script).toContain("RTCPeerConnection");
    expect(script).toContain("webkitRTCPeerConnection");
  });

  test("its host match mirrors the allowlist rule (exact host or subdomain)", () => {
    expect(egressGuardScript(["example.com"])).toContain('host === e || host.endsWith("." + e)');
  });

  test("is a single self-contained IIFE", () => {
    const script = egressGuardScript([]);
    expect(script.startsWith("(function(){")).toBe(true);
    expect(script.trimEnd().endsWith("})();")).toBe(true);
  });
});
