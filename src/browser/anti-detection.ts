import type { CdpClient } from "./cdp";

/**
 * The fingerprint half of contained browsing. Driving a dedicated Chrome over raw CDP sets the
 * automation tells that Cloudflare Turnstile / Google flag on sight - above all `navigator.webdriver`,
 * which the CDP debugger attach flips to `true`. `antiDetectionScript` builds a self-contained IIFE
 * injected at document-start on EVERY page and frame (via `Page.addScriptToEvaluateOnNewDocument`,
 * the same channel the egress guard uses), so it runs before any page code can read the tells.
 *
 * This shim is strictly SUBORDINATE to the default-deny egress allowlist: it only helps the agent
 * pass challenges on hosts that are ALREADY allowed. It never touches navigation, fetch, requests, or
 * egress, and is never a path to reach a disallowed host - the allowlist remains the sole enforcement
 * layer; this is purely fingerprint shimming on allowed pages. Every mutation is guarded and uses
 * `Object.defineProperty` where appropriate, mirroring egress-guard.ts, so a property redefine can
 * never throw and abort the IIFE. The set is the focused one that matters for a REAL Chrome:
 *
 *  - `navigator.webdriver` => false (the key tell; CDP attach sets it true).
 *  - `navigator.plugins` / `navigator.mimeTypes` => a realistic, non-empty PDF-viewer set (an empty
 *    plugins list is itself a strong bot signal); plugins is only spoofed where it is empty/absent so
 *    a real Chrome's native PluginArray is left untouched.
 *  - `window.chrome` with `chrome.runtime` plus cheap `csi()` / `loadTimes()` stubs (real Chrome has
 *    these; automation contexts often lack them). Gaps are filled, never clobbered.
 *  - DEFENSIVE: `Permissions.query` reports notifications consistently with `Notification.permission`
 *    instead of the automation "denied" tell, and `navigator.languages` is kept non-empty.
 */
export function antiDetectionScript(): string {
  // NB: kept as a single self-contained IIFE string - it runs in the page's realm, not ours.
  return `(function(){
  try {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: function(){ return false; }, configurable: true, enumerable: true });
  } catch (e) {
    try { Object.defineProperty(navigator, "webdriver", { get: function(){ return false; }, configurable: true }); } catch (e2) {}
  }
  function defineNav(prop, getter){
    try { Object.defineProperty(navigator, prop, { get: getter, configurable: true, enumerable: true }); } catch (e) {}
  }
  try {
    var DESC = "Portable Document Format";
    var mimeData = [
      { type: "application/pdf", suffixes: "pdf", description: DESC },
      { type: "text/pdf", suffixes: "pdf", description: DESC }
    ];
    var pluginData = [
      { name: "PDF Viewer", filename: "internal-pdf-viewer", description: DESC },
      { name: "Chrome PDF Viewer", filename: "internal-pdf-viewer", description: DESC },
      { name: "Chromium PDF Viewer", filename: "internal-pdf-viewer", description: DESC },
      { name: "Microsoft Edge PDF Viewer", filename: "internal-pdf-viewer", description: DESC },
      { name: "WebKit built-in PDF", filename: "internal-pdf-viewer", description: DESC }
    ];
    function arrayLike(items, proto){
      var arr = items.slice();
      arr.item = function(i){ return this[i] || null; };
      arr.namedItem = function(n){ for (var i = 0; i < this.length; i++){ if (this[i] && this[i].name === n) return this[i]; } return null; };
      try { if (proto) Object.setPrototypeOf(arr, proto); } catch (e) {}
      return arr;
    }
    var mimeProto = (typeof MimeTypeArray !== "undefined") ? MimeTypeArray.prototype : null;
    var pluginProto = (typeof PluginArray !== "undefined") ? PluginArray.prototype : null;
    var mimeTypes = arrayLike(mimeData, mimeProto);
    var plugins = arrayLike(pluginData, pluginProto);
    if (!navigator.mimeTypes || navigator.mimeTypes.length === 0) defineNav("mimeTypes", function(){ return mimeTypes; });
    if (!navigator.plugins || navigator.plugins.length === 0) defineNav("plugins", function(){ return plugins; });
  } catch (e) {}
  try {
    if (!window.chrome) window.chrome = {};
    if (!window.chrome.runtime) window.chrome.runtime = {};
    if (typeof window.chrome.csi !== "function") window.chrome.csi = function(){ return {}; };
    if (typeof window.chrome.loadTimes !== "function") window.chrome.loadTimes = function(){ return {}; };
  } catch (e) {}
  try {
    var perms = navigator.permissions;
    if (perms && typeof perms.query === "function") {
      var realQuery = perms.query.bind(perms);
      perms.query = function(desc){
        try {
          if (desc && desc.name === "notifications") {
            var state = (typeof Notification !== "undefined" && Notification.permission) ? Notification.permission : "default";
            return Promise.resolve({ state: state, status: state, onchange: null });
          }
        } catch (e) {}
        return realQuery(desc);
      };
    }
  } catch (e) {}
  try {
    if (!navigator.languages || navigator.languages.length === 0) {
      defineNav("languages", function(){ return ["en-US", "en"]; });
    }
  } catch (e) {}
})();`;
}

/**
 * Install the anti-detection shim at document-start on one freshly-attached page/frame session, via
 * the same `Page.addScriptToEvaluateOnNewDocument` channel the egress guard uses. Best-effort: a
 * target type that rejects the command must not break session setup. The script is static (no
 * allowlist, no per-host state), so - unlike the egress guard - it never needs tracking, removal, or
 * reinstall; an egress-guard refresh removes only its own tracked script and leaves this one in place.
 */
export async function installAntiDetection(c: CdpClient, sessionId: string): Promise<void> {
  try {
    await c.send("Page.addScriptToEvaluateOnNewDocument", { source: antiDetectionScript() }, sessionId);
  } catch {
    /* a target type that doesn't support page scripts - fine to skip */
  }
}
