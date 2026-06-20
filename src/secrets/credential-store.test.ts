import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createCredentialStore } from "./credential-store";

describe("secrets/credential-store", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-cred-store-"));
    path = join(dir, "credentials.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("add returns a REDACTED credential (never the secret) and list stays redacted", async () => {
    const store = createCredentialStore(path);
    const added = await store.add({ domain: "github.com", username: "octocat", secret: "hunter2" });
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error("unreachable");
    expect(added.credential).toEqual({ id: added.credential.id, domain: "github.com", username: "octocat" });
    expect(JSON.stringify(added)).not.toContain("hunter2");

    const list = await store.list();
    expect(list).toEqual([{ id: added.credential.id, domain: "github.com", username: "octocat" }]);
    expect(JSON.stringify(list)).not.toContain("hunter2");
  });

  test("the at-rest file is owner-only 0o600 and is the only place the secret lives", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: "hunter2" });
    const mode = (await stat(path)).mode & 0o777;
    expect(mode).toBe(0o600);
    // The owner-only file IS the trust boundary (exactly like provider.json), so the secret is at rest here...
    const onDisk = await readFile(path, "utf8");
    expect(onDisk).toContain("hunter2");
    // ...but it is never readable by group/other.
  });

  test("re-writing a credential tightens perms on a pre-existing loose file (chmod backstop)", async () => {
    await writeFile(path, JSON.stringify({ version: 1, credentials: [] }), { mode: 0o644 });
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: "hunter2" });
    expect(((await stat(path)).mode & 0o777)).toBe(0o600);
  });

  test("remove deletes by id; removing an unknown id reports removed:false", async () => {
    const store = createCredentialStore(path);
    const added = await store.add({ domain: "github.com", username: "octocat", secret: "hunter2" });
    if (!added.ok) throw new Error("unreachable");
    expect(await store.remove("nope")).toEqual({ removed: false });
    expect(await store.remove(added.credential.id)).toEqual({ removed: true });
    expect(await store.list()).toEqual([]);
  });

  test("add rejects an invalid domain without writing anything", async () => {
    const store = createCredentialStore(path);
    const bad = await store.add({ domain: "/not a host", username: "u", secret: "s" });
    expect(bad).toEqual({ ok: false, reason: "invalid_domain" });
    expect(await store.list()).toEqual([]);
  });

  test("resolveForOrigin enforces https + exact-or-subdomain and returns the secret only for a real match", async () => {
    const store = createCredentialStore(path);
    await store.add({ domain: "github.com", username: "octocat", secret: "gh-secret" });

    const ok = await store.resolveForOrigin("https://login.github.com/");
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error("unreachable");
    expect(ok.record).toMatchObject({ domain: "github.com", username: "octocat", secret: "gh-secret" });

    expect(await store.resolveForOrigin("http://github.com/")).toEqual({ ok: false, reason: "not_https" });
    expect(await store.resolveForOrigin("https://github.com.evil.com/")).toEqual({ ok: false, reason: "no_match" });
    expect(await store.resolveForOrigin("https://evil.com/")).toEqual({ ok: false, reason: "no_match" });
  });

  test("a corrupt store fails CLOSED for resolveForOrigin (never fills) instead of crashing", async () => {
    await writeFile(path, "{ this is not json", { mode: 0o600 });
    const store = createCredentialStore(path);
    expect(await store.resolveForOrigin("https://github.com/")).toEqual({ ok: false, reason: "no_match" });
  });

  test("the store NEVER writes the secret to any console surface", async () => {
    const captured: string[] = [];
    const sinks = ["log", "error", "warn", "info", "debug"] as const;
    const originals = sinks.map((k) => [k, console[k]] as const);
    for (const k of sinks) console[k] = ((...a: unknown[]) => captured.push(a.map(String).join(" "))) as typeof console.log;
    try {
      const store = createCredentialStore(path);
      const added = await store.add({ domain: "github.com", username: "octocat", secret: "ULTRA-SECRET-VALUE" });
      if (!added.ok) throw new Error("unreachable");
      await store.list();
      await store.resolveForOrigin("https://github.com/");
      await store.remove(added.credential.id);
    } finally {
      for (const [k, fn] of originals) console[k] = fn as typeof console.log;
    }
    expect(captured.join("\n")).not.toContain("ULTRA-SECRET-VALUE");
  });
});
