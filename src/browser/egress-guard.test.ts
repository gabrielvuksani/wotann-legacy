import { test, expect, describe } from "bun:test";

import { egressAllowlistAssignmentScript, egressGuardScript } from "./egress-guard";

describe("browser/egress-guard", () => {
  test("embeds the normalized allowlist (lowercased, trimmed, empties dropped)", () => {
    expect(egressGuardScript(["  Example.COM ", "", "wikipedia.org"])).toContain('["example.com","wikipedia.org"]');
  });

  test("guards WebSocket and disables WebRTC (incl. vendor-prefixed)", () => {
    const script = egressGuardScript(["example.com"]);
    expect(script).toContain("window.WebSocket");
    expect(script).toContain("__wotannAgentAllowlist");
    expect(script).toContain("blocked by agent egress policy");
    expect(script).toContain("WebRTC disabled by agent egress policy");
    expect(script).toContain("RTCPeerConnection");
    expect(script).toContain("webkitRTCPeerConnection");
  });

  test("its host match mirrors the allowlist rule (exact host or subdomain)", () => {
    expect(egressGuardScript(["example.com"])).toContain('host === e || host.endsWith("." + e)');
  });

  test("can update the page allowlist without reinstalling the wrapper", () => {
    const script = egressAllowlistAssignmentScript(["docs.example.com"]);
    expect(script).toContain("__wotannAgentAllowlist");
    expect(script).toContain('["docs.example.com"]');
    expect(script).not.toContain("window.WebSocket");
  });

  test("is a single self-contained IIFE", () => {
    const script = egressGuardScript([]);
    expect(script.startsWith("(function(){")).toBe(true);
    expect(script.trimEnd().endsWith("})();")).toBe(true);
  });
});
