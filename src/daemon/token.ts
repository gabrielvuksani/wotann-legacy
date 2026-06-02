import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const TOKEN_RE = /^[0-9a-f]{64}$/; // 32 bytes, hex

/** A fresh 32-byte token as 64 hex characters. */
export function generateToken(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Return the token stored at `path`, creating (and persisting, 0600) one if it
 * is missing or malformed. The daemon and its clients read the same file.
 */
export async function loadOrCreateToken(path: string): Promise<string> {
  try {
    const existing = (await readFile(path, "utf8")).trim();
    if (TOKEN_RE.test(existing)) return existing;
  } catch {
    // not present yet — fall through and create
  }
  const token = generateToken();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, token, { encoding: "utf8", mode: 0o600 });
  await chmod(path, 0o600).catch(() => {});
  return token;
}
