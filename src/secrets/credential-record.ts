import { credentialHostMatches, httpsOriginHost, normalizeCredentialDomain } from "./credential-domain";

/**
 * One stored login. The `secret` is the login secret held AT REST in the owner-only 0o600 store
 * (exactly the discipline provider.json uses for the API key: the daemon home is the trust boundary).
 * The feature spec calls this `secretRef`; with the file backend the credential id IS that reference -
 * a caller names a credential by id/domain and the daemon resolves the at-rest secret internally. The
 * secret is NEVER projected to the model: `redactCredential` is the only shape that crosses to a
 * model/UI surface. Records are immutable (readonly); updates return new values.
 */
export interface CredentialRecord {
  readonly id: string;
  readonly domain: string;
  readonly username: string;
  readonly secret: string;
}

/** The redacted projection - id + domain + username ONLY, never the secret. The list/RPC shape. */
export interface RedactedCredential {
  readonly id: string;
  readonly domain: string;
  readonly username: string;
}

/** What the user supplies to add a login. The secret is validated then stored, never echoed back. */
export interface CredentialInput {
  readonly domain: string;
  readonly username: string;
  readonly secret: string;
}

export type CredentialDraft =
  | { readonly ok: true; readonly record: CredentialRecord }
  | { readonly ok: false; readonly reason: "invalid_domain" | "empty_username" | "empty_secret" };

/** Why a resolution refused. Never leaks which other credentials exist - just the reason this origin failed. */
export type ResolveFailure = "not_https" | "no_match" | "origin_mismatch" | "ambiguous";

export type CredentialResolution =
  | { readonly ok: true; readonly record: CredentialRecord }
  | { readonly ok: false; readonly reason: ResolveFailure };

/** A credential selector the fill path may pass to disambiguate; it can never override the live origin. */
export interface CredentialSelector {
  readonly id?: string;
  readonly domain?: string;
}

/**
 * Validate and canonicalize a user-entered login into a record. Boundary validation: the domain is
 * normalized to a bare host (and rejected if it is not a host), and both username and secret must be
 * non-empty. Pure - the caller supplies the id (so id generation stays in the imperative shell).
 */
export function buildCredentialRecord(input: CredentialInput, id: string): CredentialDraft {
  const domain = normalizeCredentialDomain(input.domain);
  if (domain === null) return { ok: false, reason: "invalid_domain" };
  if (input.username.trim().length === 0) return { ok: false, reason: "empty_username" };
  if (input.secret.length === 0) return { ok: false, reason: "empty_secret" };
  return { ok: true, record: { id, domain, username: input.username, secret: input.secret } };
}

/** Drop the secret. The ONLY shape that may cross to the model, the activity feed, or the app UI. */
export function redactCredential(record: CredentialRecord): RedactedCredential {
  return { id: record.id, domain: record.domain, username: record.username };
}

/** Redact a whole list (the `credentials.list` body). */
export function redactList(records: readonly CredentialRecord[]): readonly RedactedCredential[] {
  return records.map(redactCredential);
}

/** Append a record, returning a NEW array (immutable - the input is untouched). */
export function addCredentialRecord(
  records: readonly CredentialRecord[],
  record: CredentialRecord,
): readonly CredentialRecord[] {
  return [...records, record];
}

/** Remove a record by id, returning a NEW array plus whether anything was removed. */
export function removeCredentialRecord(
  records: readonly CredentialRecord[],
  id: string,
): { readonly next: readonly CredentialRecord[]; readonly removed: boolean } {
  const next = records.filter((r) => r.id !== id);
  return { next, removed: next.length !== records.length };
}

/**
 * Resolve the single credential that may fill a live page origin - the security gate, pure and total.
 *
 * Order of enforcement (each step can only refuse, never widen):
 *  1. The origin MUST be https; http and every non-web scheme refuse (`not_https`).
 *  2. Candidates are the records whose registered domain covers the LIVE host by exact-or-subdomain.
 *     The live host comes from the caller's real page origin, never a model claim, so a lookalike
 *     suffix / path / userinfo / IDN-homograph origin already collapsed to its true host upstream.
 *  3. A `domain` selector must ALSO match the live host, or it is an `origin_mismatch` (a model that
 *     names a different domain than the page it is on cannot redirect the fill - the real origin wins).
 *  4. An `id` selector narrows to that one record (still within the origin-matched set).
 *  5. Exactly one survivor fills; zero is `no_match`; more than one with no selector is `ambiguous`
 *     (we refuse to guess between two logins for the same site).
 */
export function resolveRecordForOrigin(
  records: readonly CredentialRecord[],
  originUrl: string,
  selector: CredentialSelector = {},
): CredentialResolution {
  const host = httpsOriginHost(originUrl);
  if (host === null) return { ok: false, reason: "not_https" };

  if (selector.domain !== undefined && !credentialHostMatches(selector.domain, host)) {
    return { ok: false, reason: "origin_mismatch" };
  }

  let candidates = records.filter((r) => credentialHostMatches(r.domain, host));
  if (selector.domain !== undefined) {
    const wanted = normalizeCredentialDomain(selector.domain);
    candidates = candidates.filter((r) => r.domain === wanted);
  }
  if (selector.id !== undefined) {
    candidates = candidates.filter((r) => r.id === selector.id);
  }

  if (candidates.length === 0) return { ok: false, reason: "no_match" };
  if (candidates.length > 1) return { ok: false, reason: "ambiguous" };
  return { ok: true, record: candidates[0]! };
}
