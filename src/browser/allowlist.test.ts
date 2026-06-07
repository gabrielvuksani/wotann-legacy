import { test, expect, describe } from "bun:test";

import { isAllowed, isAllowedSocket, allowsRequest, webHost, normalizeUrl } from "./allowlist";

const LIST = ["example.com", "wikipedia.org"];

describe("browser/allowlist", () => {
  test("allows an exact allowlisted host", () => {
    expect(isAllowed("https://example.com/page", LIST)).toBe(true);
  });

  test("allows a subdomain of an allowlisted host", () => {
    expect(isAllowed("https://en.wikipedia.org/wiki/Bun", LIST)).toBe(true);
  });

  test("denies a host not on the list (default-deny)", () => {
    expect(isAllowed("https://evil.test/", LIST)).toBe(false);
    expect(isAllowed("https://example.com/", [])).toBe(false); // empty list allows nothing
  });

  test("does not let a lookalike host slip through", () => {
    expect(isAllowed("https://evilexample.com/", LIST)).toBe(false);
    expect(isAllowed("https://example.com.evil.test/", LIST)).toBe(false);
  });

  test("refuses non-web schemes outright (file:, data:, etc.)", () => {
    expect(isAllowed("file:///etc/passwd", LIST)).toBe(false);
    expect(isAllowed("data:text/html,<h1>x</h1>", LIST)).toBe(false);
    expect(isAllowed("javascript:alert(1)", LIST)).toBe(false);
  });

  test("refuses a malformed URL", () => {
    expect(isAllowed("not a url", LIST)).toBe(false);
    expect(webHost("not a url")).toBe(null);
  });

  test("webHost lowercases and extracts the host", () => {
    expect(webHost("https://EN.Wikipedia.ORG/x")).toBe("en.wikipedia.org");
  });

  test("normalizeUrl adds https:// to a bare host but leaves real URLs (and schemes) alone", () => {
    expect(normalizeUrl("en.wikipedia.org/wiki/Bun")).toBe("https://en.wikipedia.org/wiki/Bun");
    expect(normalizeUrl("https://example.com/x")).toBe("https://example.com/x");
    expect(normalizeUrl("file:///etc/passwd")).toBe("file:///etc/passwd"); // preserved -> isAllowed still refuses it
  });

  test("a bare allowlisted host is permitted once normalized", () => {
    expect(isAllowed(normalizeUrl("wikipedia.org/wiki/X"), LIST)).toBe(true);
    expect(isAllowed(normalizeUrl("file:///etc/passwd"), LIST)).toBe(false);
  });
});

describe("browser/allowlist allowsRequest (the request-layer egress rule)", () => {
  test("permits a web request to an allowlisted host (page + its own subresources)", () => {
    expect(allowsRequest("https://en.wikipedia.org/w/load.php", LIST)).toBe(true);
    expect(allowsRequest("http://example.com/app.js", LIST)).toBe(true);
  });

  test("blocks a web request to an off-allowlist host - the exfiltration vector", () => {
    // An <img>/fetch/XHR/beacon to a third-party host is the data-egress channel
    // that navigation-only gating left open. Default-deny closes it.
    expect(allowsRequest("https://evil.test/?steal=secret", LIST)).toBe(false);
    expect(allowsRequest("http://localhost:9999/beacon.png", LIST)).toBe(false);
    expect(allowsRequest("https://example.com/x", [])).toBe(false); // empty list allows nothing
  });

  test("passes harmless page-internal schemes (about:, blob:, data:) - no remote egress", () => {
    expect(allowsRequest("about:blank", LIST)).toBe(true);
    expect(allowsRequest("about:srcdoc", LIST)).toBe(true);
    expect(allowsRequest("blob:https://example.com/0b1e-uuid", LIST)).toBe(true);
    expect(allowsRequest("data:image/png;base64,AAAA", LIST)).toBe(true);
  });

  test("default-denies every other scheme (file:, ftp:, chrome-extension:, junk)", () => {
    expect(allowsRequest("file:///etc/passwd", LIST)).toBe(false);
    expect(allowsRequest("ftp://example.com/x", LIST)).toBe(false);
    expect(allowsRequest("chrome-extension://abcdef/page.html", LIST)).toBe(false);
    expect(allowsRequest("garbage", LIST)).toBe(false);
  });

  test("holds ws:/wss: to the same host allowlist as http (parity) - closes the socket exfil channel", () => {
    expect(allowsRequest("wss://en.wikipedia.org/feed", LIST)).toBe(true); // allowlisted (subdomain) -> ok
    expect(allowsRequest("ws://example.com/live", LIST)).toBe(true);
    expect(allowsRequest("wss://evil.test/socket", LIST)).toBe(false); // off-allowlist -> blocked
    expect(allowsRequest("ws://evil.test/socket", LIST)).toBe(false);
  });
});

// SSRF guard: a hostname allowlist alone does not stop the agent's browser reaching an internal target
// by literal IP - the cloud metadata endpoint, the loopback daemon, or the private LAN. These are denied
// UNCONDITIONALLY, even when the host is explicitly allowlisted (the case a prompt-injected page or an
// approved-by-mistake site would exploit).
describe("browser/allowlist SSRF guard (internal targets are never reachable)", () => {
  test("blocks the cloud metadata endpoint even when allowlisted", () => {
    expect(isAllowed("http://169.254.169.254/latest/meta-data/", ["169.254.169.254"])).toBe(false);
  });

  test("blocks loopback and localhost even when allowlisted (incl. the daemon's own port)", () => {
    expect(isAllowed("http://127.0.0.1:7777/rpc", ["127.0.0.1"])).toBe(false);
    expect(isAllowed("http://localhost:3000/", ["localhost"])).toBe(false);
    expect(isAllowed("http://0.0.0.0/", ["0.0.0.0"])).toBe(false);
  });

  test("blocks the private IPv4 ranges even when allowlisted", () => {
    expect(isAllowed("http://10.0.0.5/", ["10.0.0.5"])).toBe(false);
    expect(isAllowed("http://192.168.1.1/", ["192.168.1.1"])).toBe(false);
    expect(isAllowed("http://172.16.0.1/", ["172.16.0.1"])).toBe(false);
    expect(isAllowed("http://172.31.255.255/", ["172.31.255.255"])).toBe(false);
  });

  test("blocks IPv6 loopback, ULA, and link-local even when allowlisted", () => {
    expect(isAllowed("http://[::1]/", ["::1"])).toBe(false);
    expect(isAllowed("http://[fd00::1]/", ["fd00::1"])).toBe(false);
    expect(isAllowed("http://[fe80::1]/", ["fe80::1"])).toBe(false);
  });

  test("blocks internal targets at the socket and request layers too", () => {
    expect(isAllowedSocket("ws://127.0.0.1:7777/", ["127.0.0.1"])).toBe(false);
    expect(allowsRequest("http://169.254.169.254/", ["169.254.169.254"])).toBe(false);
    expect(allowsRequest("wss://10.0.0.5/", ["10.0.0.5"])).toBe(false);
  });

  test("still allows a public allowlisted host or public IP (no false positives)", () => {
    expect(isAllowed("https://example.com/", ["example.com"])).toBe(true);
    expect(isAllowed("http://8.8.8.8/", ["8.8.8.8"])).toBe(true); // a public IP literal is fine
    expect(isAllowed("http://172.32.0.1/", ["172.32.0.1"])).toBe(true); // 172.32 is outside 172.16/12
  });
});
