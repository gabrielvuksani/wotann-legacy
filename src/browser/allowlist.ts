/**
 * Default-deny domain allowlist - the containment primitive for browser actions.
 * Enforced in deterministic code *before* navigation, so a prompt-injected model
 * cannot talk its way past it. Only http/https on an allowlisted host is permitted;
 * `file:`, `data:`, and every other scheme is refused outright (the `file://`
 * exfiltration class that hit real-browser agents in 2026).
 */
function matchesHost(host: string, entry: string): boolean {
  const e = entry.toLowerCase().trim();
  if (e.length === 0) return false;
  // exact host, or a subdomain of it (the dot prevents "evilexample.com" matching "example.com")
  return host === e || host.endsWith(`.${e}`);
}

/** The host of a URL, lowercased, or null if it isn't a valid http(s) URL. */
export function webHost(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.hostname.toLowerCase();
}

/**
 * Ensure a URL has a scheme. Models (and people) often emit a bare host like
 * "en.wikipedia.org/wiki/Bun"; we default it to https. A string that already parses
 * (including `file:`/`data:`, which `isAllowed` then refuses) is left untouched.
 */
export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  try {
    new URL(trimmed);
    return trimmed;
  } catch {
    return `https://${trimmed}`;
  }
}

/**
 * Whether a host points back at this machine or a private/internal network - the SSRF class the
 * hostname allowlist alone does not catch. Denied UNCONDITIONALLY (even if allowlisted or approved):
 * the agent's browser must never reach the cloud metadata endpoint (169.254.169.254), the loopback
 * daemon (127.0.0.1), or the private LAN. Covers literal IPs (v4 and v6) and localhost - the common
 * vectors. A hostname that RESOLVES to a private IP (DNS rebinding) is a deeper async check at the
 * request-interception layer, left as a follow-up; the literal-IP gate closes the direct path.
 */
export function isInternalHost(host: string): boolean {
  // strip IPv6 brackets if a parser left them, and any trailing dot(s) - the FQDN root form "localhost."
  // (and "127.0.0.1.") resolves to loopback but would otherwise dodge the exact/suffix matches below.
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (h === "localhost" || h === "localhost.localdomain" || h.endsWith(".localhost")) return true;
  return isPrivateIPv4(h) || isInternalIPv6(h);
}

/** A loopback / private / link-local / CGNAT IPv4 literal (the ranges that never leave the network). */
function isPrivateIPv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m === null) return false;
  const parts = m.slice(1, 5).map(Number);
  if (parts.some((n) => n > 255)) return false; // not a valid IPv4
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true; // this-host, private-10/8, loopback-127/8
  if (a === 169 && b === 254) return true; // link-local 169.254/16 (incl. the cloud metadata endpoint)
  if (a === 172 && b >= 16 && b <= 31) return true; // private 172.16/12
  if (a === 192 && b === 168) return true; // private 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  return false;
}

/** A loopback / unspecified / ULA / link-local IPv6 literal, including IPv4-mapped private addresses. */
function isInternalIPv6(host: string): boolean {
  if (host === "::1" || host === "::") return true; // loopback, unspecified
  if (host.startsWith("fc") || host.startsWith("fd")) return true; // unique-local fc00::/7
  if (/^fe[89ab]/.test(host)) return true; // link-local fe80::/10
  const mapped = host.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/); // IPv4-mapped ::ffff:a.b.c.d
  return mapped !== null && isPrivateIPv4(mapped[1]!);
}

/**
 * Whether the agent may navigate to `url`. The SSRF/internal floor is checked FIRST and is
 * unconditional - loopback, the daemon, cloud metadata, and private/LAN/CGNAT are refused at every
 * access level, even when allowlisted or under free egress. With `freeEgress` (the full/autopilot
 * autonomy grant) any PUBLIC host is permitted; otherwise it is default-deny against the allowlist.
 */
export function isAllowed(url: string, allowlist: readonly string[], freeEgress = false): boolean {
  const host = webHost(url);
  if (host === null) return false;
  if (isInternalHost(host)) return false; // never reach loopback / private / metadata, at every level
  if (freeEgress) return true; // full/autopilot: web read egress is free (any public host)
  return allowlist.some((entry) => matchesHost(host, entry));
}

/**
 * Page-internal schemes that carry no remote egress: inline data, in-memory blobs,
 * and the browser's own `about:` pages. A subresource on one of these never leaves
 * the machine, so it's safe to pass even though it isn't an allowlisted host.
 */
const INTERNAL_SCHEMES: readonly string[] = ["about:", "blob:", "data:"];

/** Whether a WebSocket (`ws:`/`wss:`) URL may open. Same shape as `isAllowed`: the SSRF/internal floor
 * is unconditional at every level, `freeEgress` permits any public host, otherwise default-deny against
 * the allowlist. CDP Fetch doesn't reliably pause WebSocket upgrades, so the page-layer egress guard
 * (`egress-guard.ts`) enforces this too; keeping it here gives parity if Fetch *does* see the upgrade. */
export function isAllowedSocket(url: string, allowlist: readonly string[], freeEgress = false): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.length === 0) return false;
  if (isInternalHost(host)) return false; // same SSRF floor as http(s), at every level
  if (freeEgress) return true; // full/autopilot: a public socket host follows the same free-egress rule
  return allowlist.some((entry) => matchesHost(host, entry));
}

/**
 * A small curated set of well-known static-asset CDNs (web fonts, CSS, JS). Under the gated (ask/read)
 * default-deny, an already-allowed page's subresources on these hosts are permitted so the page renders
 * instead of breaking. These are major, trusted, static-asset hosts: a GET to one carries no exfil risk
 * a GET does not (an attacker cannot read the request back out of Cloudflare/Google/jsDelivr/unpkg).
 * Scope is deliberately narrow - HTTP(S) GET subresources only, never WebSockets, never the navigation
 * gate, and never an internal target. Under free egress this set is moot (all public hosts are allowed).
 */
export const STATIC_ASSET_CDN_HOSTS: readonly string[] = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "cdnjs.cloudflare.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
];

/** Whether `host` is one of the curated static-asset CDNs (exact host or a subdomain of one). */
export function isStaticAssetCdnHost(host: string): boolean {
  const h = host.toLowerCase();
  return STATIC_ASSET_CDN_HOSTS.some((entry) => h === entry || h.endsWith(`.${entry}`));
}

/**
 * The request-layer egress rule, applied to EVERY request the page makes - not just
 * top-level navigations. A web (`http`/`https`) request must hit an allowlisted host;
 * a `ws:`/`wss:` socket is held to the same host allowlist; a page-internal scheme passes;
 * everything else (`file:`, `ftp:`, extensions, junk) is default-denied. This is what closes the
 * data-exfiltration channel a prompt-injected page would otherwise reach through an `<img>`, `fetch`,
 * XHR, beacon, or socket to a third-party host.
 */
export function allowsRequest(url: string, allowlist: readonly string[], freeEgress = false): boolean {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    if (isAllowed(url, allowlist, freeEgress)) return true;
    // isAllowed denied: either an internal host (SSRF, refused at every level) or, in gated mode, an
    // off-list host. Permit the latter ONLY when it is a well-known static-asset CDN, so an allowed
    // page's fonts/CSS/JS load. Internal hosts never qualify; free egress already settled above.
    const host = webHost(url);
    return !freeEgress && host !== null && !isInternalHost(host) && isStaticAssetCdnHost(host);
  }
  if (url.startsWith("ws://") || url.startsWith("wss://")) return isAllowedSocket(url, allowlist, freeEgress);
  return INTERNAL_SCHEMES.some((scheme) => url.startsWith(scheme));
}
