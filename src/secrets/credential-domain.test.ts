import { describe, expect, test } from "bun:test";

import { credentialHostMatches, httpsOriginHost, normalizeCredentialDomain } from "./credential-domain";

// The prompt-injection-safe core: a stored credential's registered domain matches a LIVE page host
// only by the exact-or-subdomain rule (the same shape as browser/allowlist matchesHost). These tests
// name every adversarial case from the feature's non-negotiable property 2.
describe("secrets/credential-domain credentialHostMatches", () => {
  test("exact host matches", () => {
    expect(credentialHostMatches("github.com", "github.com")).toBe(true);
  });

  test("subdomain of the registered domain matches (login.github.com on github.com)", () => {
    expect(credentialHostMatches("github.com", "login.github.com")).toBe(true);
    expect(credentialHostMatches("github.com", "deep.login.github.com")).toBe(true);
  });

  test("REFUSE lookalike suffix: github.com.evil.com must never match github.com", () => {
    expect(credentialHostMatches("github.com", "github.com.evil.com")).toBe(false);
  });

  test("REFUSE bare prefix glue: evilgithub.com must never match github.com (the dot guard)", () => {
    expect(credentialHostMatches("github.com", "evilgithub.com")).toBe(false);
    expect(credentialHostMatches("github.com", "notgithub.com")).toBe(false);
  });

  test("REFUSE parent domain: a credential for login.github.com does not fill on github.com", () => {
    expect(credentialHostMatches("login.github.com", "github.com")).toBe(false);
  });

  test("REFUSE different TLD: github.com credential does not match github.org / github.io", () => {
    expect(credentialHostMatches("github.com", "github.org")).toBe(false);
    expect(credentialHostMatches("github.com", "github.io")).toBe(false);
  });

  test("case-insensitive (a host the model upper-cases cannot dodge the match)", () => {
    expect(credentialHostMatches("GitHub.com", "github.com")).toBe(true);
    expect(credentialHostMatches("github.com", "LOGIN.GITHUB.COM")).toBe(true);
  });

  test("trailing-dot FQDN root form is neutralized (github.com. and host github.com.)", () => {
    expect(credentialHostMatches("github.com.", "github.com")).toBe(true);
    expect(credentialHostMatches("github.com", "login.github.com.")).toBe(true);
  });

  test("empty / whitespace inputs never match", () => {
    expect(credentialHostMatches("", "github.com")).toBe(false);
    expect(credentialHostMatches("github.com", "")).toBe(false);
    expect(credentialHostMatches("   ", "github.com")).toBe(false);
  });
});

describe("secrets/credential-domain httpsOriginHost", () => {
  test("returns the lowercased host for an https origin", () => {
    expect(httpsOriginHost("https://github.com/login")).toBe("github.com");
    expect(httpsOriginHost("https://Login.GitHub.com/")).toBe("login.github.com");
  });

  test("REFUSE http (non-TLS): returns null so the fill cannot proceed over http", () => {
    expect(httpsOriginHost("http://github.com/login")).toBeNull();
  });

  test("REFUSE non-web schemes (file:, data:, about:, ftp:)", () => {
    expect(httpsOriginHost("file:///etc/passwd")).toBeNull();
    expect(httpsOriginHost("data:text/html,hi")).toBeNull();
    expect(httpsOriginHost("about:blank")).toBeNull();
    expect(httpsOriginHost("ftp://github.com")).toBeNull();
  });

  test("path-as-host trick: evil.com/github.com resolves to host evil.com, not github.com", () => {
    // The model claims a github.com login should fill, but the real origin host is evil.com.
    expect(httpsOriginHost("https://evil.com/github.com")).toBe("evil.com");
    expect(credentialHostMatches("github.com", httpsOriginHost("https://evil.com/github.com")!)).toBe(false);
  });

  test("userinfo @ trick: https://github.com@evil.com resolves to host evil.com", () => {
    expect(httpsOriginHost("https://github.com@evil.com/login")).toBe("evil.com");
    expect(credentialHostMatches("github.com", httpsOriginHost("https://github.com@evil.com/login")!)).toBe(false);
  });

  test("IDN homograph is punycode-normalized away from the ASCII target", () => {
    // 'gіthub.com' with a Cyrillic 'і' (U+0456) parses to a distinct xn-- host, never the ASCII github.com.
    const host = httpsOriginHost("https://gіthub.com/login");
    expect(host).not.toBe("github.com");
    expect(credentialHostMatches("github.com", host!)).toBe(false);
  });

  test("port does not change host identity (github.com:8443 is still github.com)", () => {
    expect(httpsOriginHost("https://github.com:8443/login")).toBe("github.com");
  });

  test("garbage / empty returns null", () => {
    expect(httpsOriginHost("not a url")).toBeNull();
    expect(httpsOriginHost("")).toBeNull();
  });
});

describe("secrets/credential-domain normalizeCredentialDomain", () => {
  test("a bare host is kept, lowercased, trailing dot stripped", () => {
    expect(normalizeCredentialDomain("GitHub.com")).toBe("github.com");
    expect(normalizeCredentialDomain("github.com.")).toBe("github.com");
    expect(normalizeCredentialDomain("  login.github.com  ")).toBe("login.github.com");
  });

  test("a pasted URL is reduced to its host (scheme/path/port stripped)", () => {
    expect(normalizeCredentialDomain("https://github.com/login?next=1")).toBe("github.com");
    expect(normalizeCredentialDomain("http://login.github.com:8443/")).toBe("login.github.com");
  });

  test("rejects empty, whitespace, and host-less input", () => {
    expect(normalizeCredentialDomain("")).toBeNull();
    expect(normalizeCredentialDomain("   ")).toBeNull();
    expect(normalizeCredentialDomain("/just/a/path")).toBeNull();
  });

  test("rejects a value with internal whitespace (not a real host)", () => {
    expect(normalizeCredentialDomain("git hub.com")).toBeNull();
  });

  test("rejects a bare single-label host / TLD so one secret cannot fill across a whole suffix", () => {
    // A credential registered as "com" would match (and fill on) EVERY *.com site - the over-broad
    // registration the security review flagged. Single-label hosts are refused at the boundary.
    expect(normalizeCredentialDomain("com")).toBeNull();
    expect(normalizeCredentialDomain("io")).toBeNull();
    expect(normalizeCredentialDomain("localhost")).toBeNull();
    expect(normalizeCredentialDomain("com.")).toBeNull();
    expect(normalizeCredentialDomain("https://com/login")).toBeNull();
    // A real registrable domain (>= 2 labels) still passes.
    expect(normalizeCredentialDomain("github.com")).toBe("github.com");
    expect(normalizeCredentialDomain("login.github.com")).toBe("login.github.com");
  });

  test("rejects malformed dot sequences (empty labels)", () => {
    expect(normalizeCredentialDomain(".github.com")).toBeNull();
    expect(normalizeCredentialDomain("github..com")).toBeNull();
  });
});
