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

/** Whether the agent may navigate to `url` given the allowlist. Default-deny. */
export function isAllowed(url: string, allowlist: readonly string[]): boolean {
  const host = webHost(url);
  if (host === null) return false;
  return allowlist.some((entry) => matchesHost(host, entry));
}

/**
 * Page-internal schemes that carry no remote egress: inline data, in-memory blobs,
 * and the browser's own `about:` pages. A subresource on one of these never leaves
 * the machine, so it's safe to pass even though it isn't an allowlisted host.
 */
const INTERNAL_SCHEMES: readonly string[] = ["about:", "blob:", "data:"];

/** Whether a WebSocket (`ws:`/`wss:`) URL targets an allowlisted host - the same default-deny rule
 * as http(s). CDP Fetch doesn't reliably pause WebSocket upgrades, so the page-layer egress guard
 * (`egress-guard.ts`) enforces this too; keeping it here gives parity if Fetch *does* see the upgrade. */
export function isAllowedSocket(url: string, allowlist: readonly string[]): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.length === 0) return false;
  return allowlist.some((entry) => matchesHost(host, entry));
}

/**
 * The request-layer egress rule, applied to EVERY request the page makes - not just
 * top-level navigations. A web (`http`/`https`) request must hit an allowlisted host;
 * a `ws:`/`wss:` socket is held to the same host allowlist; a page-internal scheme passes;
 * everything else (`file:`, `ftp:`, extensions, junk) is default-denied. This is what closes the
 * data-exfiltration channel a prompt-injected page would otherwise reach through an `<img>`, `fetch`,
 * XHR, beacon, or socket to a third-party host.
 */
export function allowsRequest(url: string, allowlist: readonly string[]): boolean {
  if (url.startsWith("http://") || url.startsWith("https://")) return isAllowed(url, allowlist);
  if (url.startsWith("ws://") || url.startsWith("wss://")) return isAllowedSocket(url, allowlist);
  return INTERNAL_SCHEMES.some((scheme) => url.startsWith(scheme));
}
