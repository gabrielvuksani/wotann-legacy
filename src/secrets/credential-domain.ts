/**
 * Domain scoping for the credential vault - the prompt-injection-safe core.
 *
 * A stored credential carries a registered domain (e.g. "github.com"). It may be filled into a live
 * page ONLY when the page's real origin host matches that domain by the exact-or-subdomain rule. This
 * is the SAME shape as browser/allowlist `matchesHost`/`webHost`: the leading dot in `.${entry}` is the
 * anti-lookalike guard, so "github.com.evil.com" can never match "github.com". We deliberately mirror
 * that proven shape here instead of importing it, because the credential floor is https-only (a login
 * over http is refused) and must not weaken or be coupled to the navigation allowlist.
 *
 * Pure: no I/O, no daemon state. Tested exhaustively against every adversarial case (lookalike suffix,
 * parent domain, different TLD, http, path-as-host, userinfo `@`, IDN homograph, trailing dot, case).
 */

/** A host with any trailing FQDN-root dots stripped and lowercased. "github.com." -> "github.com". */
function canonicalHost(host: string): string {
  return host.toLowerCase().trim().replace(/\.+$/, "");
}

/**
 * Whether a live page host is covered by a registered credential domain: the exact host, or a
 * subdomain of it. The `.${domain}` suffix guard is what stops "github.com.evil.com" (a lookalike
 * suffix) and "evilgithub.com" (bare prefix glue) from ever matching "github.com". A credential
 * registered on a subdomain (login.github.com) does NOT match its parent (github.com).
 */
export function credentialHostMatches(registeredDomain: string, liveHost: string): boolean {
  const domain = canonicalHost(registeredDomain);
  const host = canonicalHost(liveHost);
  if (domain.length === 0 || host.length === 0) return false;
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * The host of an origin URL, lowercased and canonicalized, ONLY when it is https. Returns null for
 * http (non-TLS, refused - a credential must never be filled over http), for non-web schemes
 * (file:/data:/about:/ftp:), and for anything that does not parse. Because it returns `URL.hostname`,
 * a path-as-host trick ("https://evil.com/github.com" -> "evil.com"), a userinfo trick
 * ("https://github.com@evil.com" -> "evil.com"), and an IDN homograph (punycode "xn--...") all
 * collapse to the real host before any matching runs. A port is not part of host identity.
 */
export function httpsOriginHost(originUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(originUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null; // REQUIRE https - refuse http and every other scheme
  const host = canonicalHost(parsed.hostname);
  return host.length > 0 ? host : null;
}

/**
 * Normalize a user-entered registered domain to a bare host: accept a bare host ("github.com") or a
 * pasted URL ("https://github.com/login") and reduce to the host, lowercased, trailing dot stripped.
 * Returns null for empty/whitespace, host-less input, or a value with internal whitespace (not a host).
 * This is the boundary validation for `credentials.add`; the secret's scope is only as trustworthy as
 * the domain it is bound to, so we store a clean canonical host, never a path or a typo with spaces.
 */
/**
 * A plausible registrable host: at least two non-empty dot-separated labels. This refuses a bare
 * single-label host - a TLD like "com"/"io" or "localhost" - which, if stored as a credential domain,
 * would match (and fill on) EVERY subdomain of that whole suffix. A multi-label public suffix
 * ("co.uk", "github.io") is NOT fully caught here without a public-suffix list; that remains a
 * documented deferred hardening (registration-time, user-initiated, never page-controllable).
 */
function isRegistrableHost(host: string): boolean {
  const labels = host.split(".");
  return labels.length >= 2 && labels.every((label) => label.length > 0);
}

export function normalizeCredentialDomain(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null;
  let host: string;
  // A pasted URL (has a scheme) is reduced to its hostname; a bare host is taken as-is.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      host = canonicalHost(new URL(trimmed).hostname);
    } catch {
      return null;
    }
  } else {
    // A bare value must look like a host, not a path or a fragment.
    if (trimmed.includes("/")) return null;
    host = canonicalHost(trimmed);
  }
  return isRegistrableHost(host) ? host : null;
}
