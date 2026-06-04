/**
 * The page-layer half of egress containment - for the two channels the CDP Fetch firewall can't
 * reach: WebSocket upgrades (Fetch doesn't reliably pause them) and WebRTC (peer-to-peer/UDP, entirely
 * below the HTTP layer). `egressGuardScript` builds a self-contained script injected at document-start
 * on EVERY page and frame (via `Page.addScriptToEvaluateOnNewDocument`), so it runs before any page
 * code and a prompt-injected page can't grab the original constructors first.
 *
 *  - `WebSocket` is wrapped to keep allowlist parity with HTTP: a socket to an allowlisted host is
 *    permitted, anything else throws. The host match mirrors `allowlist.ts` (exact host or subdomain).
 *  - `RTCPeerConnection` (and vendor-prefixed variants) are replaced with a throwing stub - WebRTC is
 *    disabled outright, since the agent never needs it and it can exfiltrate below the HTTP layer.
 */
export function egressGuardScript(allowlist: readonly string[]): string {
  const allow = JSON.stringify(allowlist.map((entry) => entry.toLowerCase().trim()).filter((entry) => entry.length > 0));
  // NB: kept as a single self-contained IIFE string - it runs in the page's realm, not ours.
  return `(function(){
  var ALLOW = ${allow};
  function hostAllowed(host){
    host = String(host).toLowerCase();
    for (var i = 0; i < ALLOW.length; i++){ var e = ALLOW[i]; if (host === e || host.endsWith("." + e)) return true; }
    return false;
  }
  try {
    var RealWS = window.WebSocket;
    if (RealWS) {
      var GuardedWS = function(url, protocols){
        var host = ""; try { host = new URL(url, location.href).hostname; } catch (e) {}
        if (!hostAllowed(host)) throw new DOMException("WebSocket to '" + host + "' blocked by agent egress policy", "SecurityError");
        return protocols === undefined ? new RealWS(url) : new RealWS(url, protocols);
      };
      GuardedWS.prototype = RealWS.prototype;
      GuardedWS.CONNECTING = RealWS.CONNECTING; GuardedWS.OPEN = RealWS.OPEN; GuardedWS.CLOSING = RealWS.CLOSING; GuardedWS.CLOSED = RealWS.CLOSED;
      try { Object.defineProperty(window, "WebSocket", { value: GuardedWS, writable: false, configurable: false }); }
      catch (e) { window.WebSocket = GuardedWS; }
    }
  } catch (e) {}
  try {
    var blockRTC = function(){ throw new DOMException("WebRTC disabled by agent egress policy", "NotAllowedError"); };
    ["RTCPeerConnection", "webkitRTCPeerConnection", "mozRTCPeerConnection"].forEach(function(k){
      try { Object.defineProperty(window, k, { value: blockRTC, writable: false, configurable: false }); }
      catch (e) { try { window[k] = blockRTC; } catch (e2) {} }
    });
  } catch (e) {}
})();`;
}
