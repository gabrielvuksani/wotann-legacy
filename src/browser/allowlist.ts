/**
 * Default-deny domain allowlist — the containment primitive for browser actions.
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
