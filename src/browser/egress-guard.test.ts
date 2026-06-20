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

  test("gated by default: free egress is off and the WebSocket guard holds to the allowlist", () => {
    const script = egressGuardScript(["example.com"]);
    expect(script).toContain("__wotannAgentFreeEgress");
    expect(script).toContain("host === e || host.endsWith(\".\" + e)");
  });

  test("free egress: the page guard allows any non-internal host but still blocks loopback/private (WS floor)", () => {
    const free = egressGuardScript(["example.com"], true);
    // the free-egress flag is embedded and the WS guard consults the internal-host floor FIRST
    expect(free).toContain("__wotannAgentFreeEgress");
    expect(free).toContain("if (hostIsInternal(host)) return false");
    expect(free).toContain("currentFree()");
    expect(free).toContain("=== 127"); // loopback range encoded
    expect(free).toContain("=== 254"); // link-local / cloud-metadata range encoded
    expect(free).toContain("replace(/\\.+$/"); // trailing-dot FQDN (localhost.) normalized before matching
    // WebRTC stays disabled even under free egress (a sub-HTTP exfil channel, not navigation)
    expect(free).toContain("WebRTC disabled by agent egress policy");
  });

  test("the assignment script can flip free egress live without reinstalling the wrapper", () => {
    const on = egressAllowlistAssignmentScript(["docs.example.com"], true);
    expect(on).toContain("__wotannAgentFreeEgress");
    expect(on).not.toContain("window.WebSocket");
  });
});
