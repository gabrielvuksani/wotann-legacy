/**
 * The page-layer half of egress containment - for the two channels the CDP Fetch firewall can't
 * reach: WebSocket upgrades (Fetch doesn't reliably pause them) and WebRTC (peer-to-peer/UDP, entirely
 * below the HTTP layer). `egressGuardScript` builds a self-contained script injected at document-start
 * on EVERY page and frame (via `Page.addScriptToEvaluateOnNewDocument`), so it runs before any page
 * code and a prompt-injected page can't grab the original constructors first.
 *
 *  - `WebSocket` is wrapped to keep allowlist parity with HTTP. The internal-host floor is checked
 *    FIRST (loopback / private / metadata are refused at every access level); then, under free egress
 *    (full/autopilot), any public host is permitted; otherwise the session allowlist decides.
 *  - `RTCPeerConnection` (and vendor-prefixed variants) are replaced with a throwing stub - WebRTC is
 *    disabled outright at EVERY level, since the agent never needs it and it can exfiltrate below HTTP.
 *
 * Both the allowlist and the free-egress flag live in page-global vars, so a lightweight assignment
 * script (no wrapper reinstall) can update either one live when the conversation's access level changes.
 */
const ALLOWLIST_KEY = "__wotannAgentAllowlist";
const FREE_EGRESS_KEY = "__wotannAgentFreeEgress";

function normalizedAllowlistJson(allowlist: readonly string[]): string {
  return JSON.stringify(allowlist.map((entry) => entry.toLowerCase().trim()).filter((entry) => entry.length > 0));
}

/** Assign both page-global egress vars (allowlist + free-egress flag), defining-then-updating so a
 * later refresh can flip either without reinstalling the WebSocket/WebRTC wrapper. */
function stateAssignment(allowlist: readonly string[], freeEgress: boolean): string {
  return `var NEXT_ALLOW = ${normalizedAllowlistJson(allowlist)};
  var NEXT_FREE = ${freeEgress ? "true" : "false"};
  try {
    if (Object.prototype.hasOwnProperty.call(window, "${ALLOWLIST_KEY}")) window["${ALLOWLIST_KEY}"] = NEXT_ALLOW;
    else Object.defineProperty(window, "${ALLOWLIST_KEY}", { value: NEXT_ALLOW, writable: true, configurable: false });
  } catch (e) { try { window["${ALLOWLIST_KEY}"] = NEXT_ALLOW; } catch (e2) {} }
  try {
    if (Object.prototype.hasOwnProperty.call(window, "${FREE_EGRESS_KEY}")) window["${FREE_EGRESS_KEY}"] = NEXT_FREE;
    else Object.defineProperty(window, "${FREE_EGRESS_KEY}", { value: NEXT_FREE, writable: true, configurable: false });
  } catch (e) { try { window["${FREE_EGRESS_KEY}"] = NEXT_FREE; } catch (e2) {} }`;
}

export function egressAllowlistAssignmentScript(allowlist: readonly string[], freeEgress = false): string {
  return `(function(){${stateAssignment(allowlist, freeEgress)}})();`;
}

export function egressGuardScript(allowlist: readonly string[], freeEgress = false): string {
  // NB: kept as a single self-contained IIFE string - it runs in the page's realm, not ours.
  return `(function(){
  ${stateAssignment(allowlist, freeEgress)}
  function currentAllow(){ var v = window["${ALLOWLIST_KEY}"]; return Array.isArray(v) ? v : []; }
  function currentFree(){ return window["${FREE_EGRESS_KEY}"] === true; }
  function hostIsInternal(host){
    host = String(host).toLowerCase().replace(/^\\[|\\]$/g, "").replace(/\\.+$/, "");
    if (host === "localhost" || host === "localhost.localdomain" || host.endsWith(".localhost")) return true;
    var m = host.match(/^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/);
    if (m) {
      var a = +m[1], b = +m[2];
      if (a > 255 || b > 255 || +m[3] > 255 || +m[4] > 255) return false;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      return false;
    }
    if (host === "::1" || host === "::") return true;
    if (host.indexOf("fc") === 0 || host.indexOf("fd") === 0) return true;
    if (/^fe[89ab]/.test(host)) return true;
    var mapped = host.match(/^::ffff:(\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3})$/);
    if (mapped) return hostIsInternal(mapped[1]);
    return false;
  }
  function hostAllowed(host){
    host = String(host).toLowerCase();
    if (hostIsInternal(host)) return false;
    if (currentFree()) return true;
    var ALLOW = currentAllow();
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
