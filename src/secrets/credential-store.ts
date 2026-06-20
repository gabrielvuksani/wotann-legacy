import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  addCredentialRecord,
  buildCredentialRecord,
  redactList,
  removeCredentialRecord,
  resolveRecordForOrigin,
  type CredentialInput,
  type CredentialRecord,
  type CredentialResolution,
  type CredentialSelector,
  type RedactedCredential,
} from "./credential-record";

/**
 * The owner-only credential vault at rest. This mirrors provider.json's discipline exactly: a local
 * file in the daemon home that the daemon writes 0o600 (owner read/write only), never logs, and never
 * lets cross egress. The daemon home is the trust boundary; the secret lives here in plaintext at rest
 * the same way provider.json holds the API key. (Keychain encryption is documented as deferred
 * hardening - see the feature report - because a half-working, untestable Keychain path would be worse
 * than the owner-only file that is already the established secret-at-rest pattern in this daemon.)
 *
 * On-disk shape is versioned so a future migration (e.g. a Keychain-backed secretRef) is clean.
 */
const recordSchema = z.object({
  id: z.string().min(1),
  domain: z.string().min(1),
  username: z.string(),
  secret: z.string(),
});

const fileSchema = z.object({
  version: z.literal(1),
  credentials: z.array(recordSchema),
});

/** The vault surface. `resolveForOrigin` is daemon-internal (returns the secret); the rest are redacted. */
export interface CredentialStore {
  /** Add a login. Returns the REDACTED credential (never the secret), or a validation failure reason. */
  add(input: CredentialInput): Promise<
    | { readonly ok: true; readonly credential: RedactedCredential }
    | { readonly ok: false; readonly reason: "invalid_domain" | "empty_username" | "empty_secret" }
  >;
  /** List logins, REDACTED (id + domain + username only, never the secret). */
  list(): Promise<readonly RedactedCredential[]>;
  /** Remove a login by id. */
  remove(id: string): Promise<{ readonly removed: boolean }>;
  /**
   * Resolve the one credential that may fill a LIVE page origin (https + exact-or-subdomain). Returns
   * the secret for daemon-internal use ONLY (the fill path types it server-side); callers must never
   * surface it. Fails CLOSED: a missing or corrupt store resolves to `no_match`, never a fill.
   */
  resolveForOrigin(originUrl: string, selector?: CredentialSelector): Promise<CredentialResolution>;
}

/** Read the persisted records. A missing file is an empty vault; a corrupt file throws (callers decide). */
async function readRecords(path: string): Promise<readonly CredentialRecord[]> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const parsed = fileSchema.parse(JSON.parse(raw));
  return parsed.credentials;
}

/** Persist records to the owner-only file, atomically and 0o600 - the provider.json write pattern. */
async function writeRecords(path: string, records: readonly CredentialRecord[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const body = JSON.stringify({ version: 1, credentials: [...records] } satisfies z.infer<typeof fileSchema>, null, 2) + "\n";
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, path);
  await chmod(path, 0o600).catch(() => undefined); // tighten pre-existing files too
}

export function createCredentialStore(path: string): CredentialStore {
  return {
    async add(input) {
      const draft = buildCredentialRecord(input, randomUUID());
      if (!draft.ok) return { ok: false, reason: draft.reason };
      const records = await readRecords(path);
      await writeRecords(path, addCredentialRecord(records, draft.record));
      // Return the REDACTED projection; the secret stays at rest and is never echoed back.
      return { ok: true, credential: { id: draft.record.id, domain: draft.record.domain, username: draft.record.username } };
    },

    async list() {
      return redactList(await readRecords(path));
    },

    async remove(id) {
      const records = await readRecords(path);
      const { next, removed } = removeCredentialRecord(records, id);
      if (removed) await writeRecords(path, next);
      return { removed };
    },

    async resolveForOrigin(originUrl, selector = {}) {
      // Fail closed: a missing/corrupt vault must never resolve to a fill.
      let records: readonly CredentialRecord[];
      try {
        records = await readRecords(path);
      } catch {
        return { ok: false, reason: "no_match" };
      }
      return resolveRecordForOrigin(records, originUrl, selector);
    },
  };
}
