import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { browseFillCredentials } from "./credential-fill";
import type { BrowserSession, PageView } from "./session";
import type { ToolContext } from "../tools/types";
import { createCredentialStore } from "../secrets/credential-store";
import { toolAllowed } from "../access/level";
import type { AccessLevel } from "../access/level";

const SECRET = "S3cr3t-Vault-Value-Never-Leaks";
const PAGE_STATE = "ps-1";

type FakeField = { label: string; type: string };
// By default the page has a real masked password input, so the fill's masked-field guard passes.
const DEFAULT_FIELDS: readonly FakeField[] = [
  { label: "Username", type: "text" },
  { label: "Password", type: "password" },
];

function fakeBrowser(origin: string, pageFields: readonly FakeField[] = DEFAULT_FIELDS): {
  browser: BrowserSession;
  typeCalls: { target: { role: string; name: string }; text: string }[];
} {
  const typeCalls: { target: { role: string; name: string }; text: string }[] = [];
  const view = (url: string): PageView => ({ url, title: "Login", state: PAGE_STATE, snapshot: '- RootWebArea "Login"', text: "Sign in" });
  const browser = {
    async currentPage() {
      return view(origin);
    },
    async type(target: { role: string; name: string }, text: string) {
      typeCalls.push({ target, text });
      return view(origin);
    },
    async extract(kind: string) {
      return { kind, items: pageFields.map((f) => ({ label: f.label, tag: "input", type: f.type, options: "" })) };
    },
  } as unknown as BrowserSession;
  return { browser, typeCalls };
}

/** Wire the tool's `resolveCredential` capability to a real store (the daemon adapts it the same way). */
function resolveVia(path: string): ToolContext["resolveCredential"] {
  const store = createCredentialStore(path);
  return async (input) => {
    const r = await store.resolveForOrigin(input.originUrl, { ...(input.id ? { id: input.id } : {}), ...(input.domain ? { domain: input.domain } : {}) });
    return r.ok
      ? { ok: true, id: r.record.id, domain: r.record.domain, username: r.record.username, secret: r.record.secret }
      : { ok: false, reason: r.reason };
  };
}

const fields = {
  usernameField: { role: "textbox", name: "Username" },
  passwordField: { role: "textbox", name: "Password" },
  pageState: PAGE_STATE,
};

describe("browser/credential-fill browse_fill_credentials", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-cred-fill-"));
    path = join(dir, "credentials.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("fills the matching saved login server-side and returns a receipt with NO secret", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const { browser, typeCalls } = fakeBrowser("https://github.com/login");
    const stageFrames: unknown[] = [];
    const ctx = { browser, resolveCredential: resolveVia(path), onStage: (f: unknown) => stageFrames.push(f) } as unknown as ToolContext;

    const res = await browseFillCredentials.invoke(fields, ctx);

    // The secret was typed into the page (server-side)...
    expect(typeCalls.find((c) => c.target.name === "Username")?.text).toBe("octocat");
    expect(typeCalls.find((c) => c.target.name === "Password")?.text).toBe(SECRET);
    // ...but it appears NOWHERE in the model-visible result (content, data, or any serialization).
    expect(res.ok).toBe(true);
    expect(res.content).not.toContain(SECRET);
    expect(JSON.stringify(res)).not.toContain(SECRET);
    expect(res.data).toMatchObject({ ok: true, domain: "github.com", username: "octocat", secret: "[hidden]" });
    // The username is shown (it is not the secret); the receipt names the site.
    expect(res.content).toContain("github.com");
    // The Stage/telemetry frame must not carry the secret either.
    expect(JSON.stringify(stageFrames)).not.toContain(SECRET);
  });

  test("a 'Password'-named field still fills (authorized path THROUGH the sensitive-field gate)", async () => {
    // A normal browse_type into a field named 'Password' refuses without sensitive:true. The vault fill
    // marks the secret entry sensitive internally, so the gate is satisfied and the fill proceeds.
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const { browser, typeCalls } = fakeBrowser("https://github.com/login");
    const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;

    const res = await browseFillCredentials.invoke(fields, ctx);
    expect(res.ok).toBe(true);
    expect(typeCalls.some((c) => c.target.name === "Password")).toBe(true);
  });

  test("REFUSE over http (non-TLS): no typing, no secret", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const { browser, typeCalls } = fakeBrowser("http://github.com/login");
    const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;

    const res = await browseFillCredentials.invoke(fields, ctx);
    expect(res.ok).toBe(false);
    expect(typeCalls).toHaveLength(0);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });

  test("REFUSE when the named password field is a VISIBLE (non-masked) field (anti-screenshot-exfil)", async () => {
    // Prompt-injection defense: the model names a field as the password target, but on the page that
    // field is a plain text input (would render the secret in plaintext, readable via a screenshot).
    // The fill verifies the destination is a real masked password input and refuses before any typing.
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const { browser, typeCalls } = fakeBrowser("https://github.com/login", [
      { label: "Username", type: "text" },
      { label: "Password", type: "text" }, // NOT type=password
    ]);
    const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;

    const res = await browseFillCredentials.invoke(fields, ctx);
    expect(res.ok).toBe(false);
    expect(typeCalls).toHaveLength(0);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });

  test("REFUSE lookalike origin github.com.evil.com for a github.com credential", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const { browser, typeCalls } = fakeBrowser("https://github.com.evil.com/login");
    const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;

    const res = await browseFillCredentials.invoke(fields, ctx);
    expect(res.ok).toBe(false);
    expect(typeCalls).toHaveLength(0);
  });

  test("model-claimed domain that disagrees with the live origin is refused (real origin wins)", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    await store.add({ domain: "evil.com", username: "attacker", secret: "evil-secret" });
    const { browser, typeCalls } = fakeBrowser("https://github.com/login");
    const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;

    // On a github.com page, the model claims it wants the evil.com login. The real origin wins: refuse.
    const res = await browseFillCredentials.invoke({ ...fields, domain: "evil.com" }, ctx);
    expect(res.ok).toBe(false);
    expect(typeCalls).toHaveLength(0);
    expect(JSON.stringify(res)).not.toContain("evil-secret");
  });

  test("a domain MISMATCH refuses at EVERY access level", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const levels: readonly AccessLevel[] = ["ask", "read", "full", "autopilot"];
    for (const level of levels) {
      // At read level the caution tool is not even offered (can never run); at ask/full/autopilot it
      // runs but refuses in its own body on a mismatched origin - so a mismatched fill happens at NO level.
      if (!toolAllowed(level, browseFillCredentials.risk)) continue;
      const { browser, typeCalls } = fakeBrowser("https://evil.com/login");
      const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;
      const res = await browseFillCredentials.invoke(fields, ctx);
      expect(res.ok).toBe(false);
      expect(typeCalls).toHaveLength(0);
    }
    // And the read level genuinely withholds the tool.
    expect(toolAllowed("read", browseFillCredentials.risk)).toBe(false);
  });

  test("refuses cleanly when the vault is not wired", async () => {
    const { browser, typeCalls } = fakeBrowser("https://github.com/login");
    const ctx = { browser } as unknown as ToolContext;
    const res = await browseFillCredentials.invoke(fields, ctx);
    expect(res.ok).toBe(false);
    expect(typeCalls).toHaveLength(0);
  });

  test("refuses on a stale pageState without resolving or typing the secret", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: SECRET });
    const { browser, typeCalls } = fakeBrowser("https://github.com/login");
    const ctx = { browser, resolveCredential: resolveVia(path) } as unknown as ToolContext;
    const res = await browseFillCredentials.invoke({ ...fields, pageState: "stale-token" }, ctx);
    expect(res.ok).toBe(false);
    expect(typeCalls).toHaveLength(0);
    expect(JSON.stringify(res)).not.toContain(SECRET);
  });
});
