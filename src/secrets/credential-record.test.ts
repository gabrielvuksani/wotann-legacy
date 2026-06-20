import { describe, expect, test } from "bun:test";

import {
  addCredentialRecord,
  buildCredentialRecord,
  redactCredential,
  redactList,
  removeCredentialRecord,
  resolveRecordForOrigin,
  type CredentialRecord,
} from "./credential-record";

const rec = (id: string, domain: string, username: string, secret: string): CredentialRecord => ({ id, domain, username, secret });

describe("secrets/credential-record buildCredentialRecord (boundary validation)", () => {
  test("normalizes the domain and keeps username + secret", () => {
    const built = buildCredentialRecord({ domain: "https://GitHub.com/login", username: "octocat", secret: "hunter2" }, "id-1");
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error("unreachable");
    expect(built.record).toEqual({ id: "id-1", domain: "github.com", username: "octocat", secret: "hunter2" });
  });

  test("rejects an invalid domain, empty username, and empty secret", () => {
    expect(buildCredentialRecord({ domain: "/nope", username: "u", secret: "s" }, "x").ok).toBe(false);
    expect(buildCredentialRecord({ domain: "github.com", username: "  ", secret: "s" }, "x")).toEqual({ ok: false, reason: "empty_username" });
    expect(buildCredentialRecord({ domain: "github.com", username: "u", secret: "" }, "x")).toEqual({ ok: false, reason: "empty_secret" });
  });
});

describe("secrets/credential-record redaction (list never carries the secret)", () => {
  test("redactCredential drops the secret, keeps id/domain/username", () => {
    const r = redactCredential(rec("id-1", "github.com", "octocat", "hunter2"));
    expect(r).toEqual({ id: "id-1", domain: "github.com", username: "octocat" });
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });

  test("redactList redacts every record and never serializes a secret", () => {
    const list = redactList([rec("a", "github.com", "octocat", "s3cr3t"), rec("b", "gitlab.com", "mona", "topsecret")]);
    expect(list).toEqual([
      { id: "a", domain: "github.com", username: "octocat" },
      { id: "b", domain: "gitlab.com", username: "mona" },
    ]);
    expect(JSON.stringify(list)).not.toContain("s3cr3t");
    expect(JSON.stringify(list)).not.toContain("topsecret");
  });
});

describe("secrets/credential-record immutable add / remove", () => {
  test("addCredentialRecord returns a new array, leaving the input untouched", () => {
    const before: readonly CredentialRecord[] = [rec("a", "github.com", "octocat", "s1")];
    const after = addCredentialRecord(before, rec("b", "gitlab.com", "mona", "s2"));
    expect(after).toHaveLength(2);
    expect(before).toHaveLength(1); // input not mutated
    expect(after).not.toBe(before);
  });

  test("removeCredentialRecord returns a new array and reports whether it removed", () => {
    const before: readonly CredentialRecord[] = [rec("a", "github.com", "octocat", "s1"), rec("b", "gitlab.com", "mona", "s2")];
    const hit = removeCredentialRecord(before, "a");
    expect(hit.removed).toBe(true);
    expect(hit.next.map((r) => r.id)).toEqual(["b"]);
    expect(before).toHaveLength(2); // input not mutated
    const miss = removeCredentialRecord(before, "zzz");
    expect(miss.removed).toBe(false);
    expect(miss.next).toHaveLength(2);
  });
});

describe("secrets/credential-record resolveRecordForOrigin (the security gate)", () => {
  const records: readonly CredentialRecord[] = [
    rec("gh", "github.com", "octocat", "gh-secret"),
    rec("gl", "gitlab.com", "mona", "gl-secret"),
    rec("evil", "evil.com", "attacker", "evil-secret"),
  ];

  test("exact-origin match resolves the record (with secret, for daemon-internal use)", () => {
    const r = resolveRecordForOrigin(records, "https://github.com/login");
    expect(r).toEqual({ ok: true, record: rec("gh", "github.com", "octocat", "gh-secret") });
  });

  test("subdomain origin matches the registered parent domain", () => {
    const r = resolveRecordForOrigin(records, "https://login.github.com/");
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.record.id).toBe("gh");
  });

  test("REFUSE lookalike suffix origin github.com.evil.com (resolves only the real evil.com record)", () => {
    const r = resolveRecordForOrigin(records, "https://github.com.evil.com/login");
    // The live host is github.com.evil.com -> matches evil.com, NEVER github.com.
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.record.id).toBe("evil");
    expect(r.record.domain).toBe("evil.com");
  });

  test("REFUSE parent-domain origin for a subdomain-only credential", () => {
    const subOnly = [rec("s", "login.github.com", "u", "x")];
    expect(resolveRecordForOrigin(subOnly, "https://github.com/")).toEqual({ ok: false, reason: "no_match" });
  });

  test("REFUSE http (non-TLS) origin", () => {
    expect(resolveRecordForOrigin(records, "http://github.com/login")).toEqual({ ok: false, reason: "not_https" });
  });

  test("REFUSE different-TLD origin", () => {
    expect(resolveRecordForOrigin(records, "https://github.org/login")).toEqual({ ok: false, reason: "no_match" });
  });

  test("REFUSE path-as-host (evil.com/github.com matches only evil-class records)", () => {
    const r = resolveRecordForOrigin([rec("gh", "github.com", "octocat", "gh-secret")], "https://evil.com/github.com");
    expect(r).toEqual({ ok: false, reason: "no_match" });
  });

  test("model-claimed domain that disagrees with the LIVE origin is refused (real origin wins)", () => {
    // Live page is github.com; the model claims it wants the evil.com credential. The claim cannot
    // redirect the fill to a credential that does not match the real origin.
    expect(resolveRecordForOrigin(records, "https://github.com/login", { domain: "evil.com" })).toEqual({
      ok: false,
      reason: "origin_mismatch",
    });
  });

  test("a consistent domain selector narrows but still requires the live origin to match", () => {
    const r = resolveRecordForOrigin(records, "https://github.com/login", { domain: "github.com" });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.record.id).toBe("gh");
  });

  test("an id selector that does not match the live origin's record is refused", () => {
    // id 'evil' belongs to evil.com; on a github.com page it must not resolve.
    expect(resolveRecordForOrigin(records, "https://github.com/login", { id: "evil" })).toEqual({ ok: false, reason: "no_match" });
  });

  test("ambiguity (two logins for one origin, no selector) refuses rather than guessing", () => {
    const two = [rec("gh1", "github.com", "octocat", "s1"), rec("gh2", "github.com", "mona", "s2")];
    expect(resolveRecordForOrigin(two, "https://github.com/login")).toEqual({ ok: false, reason: "ambiguous" });
    // ...but an id selector disambiguates cleanly.
    const r = resolveRecordForOrigin(two, "https://github.com/login", { id: "gh2" });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.record.username).toBe("mona");
  });
});
