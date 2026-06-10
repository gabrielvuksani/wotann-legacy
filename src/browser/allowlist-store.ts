import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { isInternalHost, normalizeUrl, webHost } from "./allowlist";

const browserAllowlistSchema = z.object({
  hosts: z.array(z.string()).default([]),
}).default({ hosts: [] });

export interface BrowserAllowlistStore {
  readonly hosts: readonly string[];
}

export function normalizeAllowlistHost(input: string): string | null {
  const host = webHost(normalizeUrl(input));
  if (host === null || host.length === 0 || isInternalHost(host)) return null;
  return host;
}

export function normalizeAllowlistHosts(inputs: readonly string[]): string[] {
  const hosts = new Set<string>();
  for (const input of inputs) {
    const host = normalizeAllowlistHost(input);
    if (host !== null) hosts.add(host);
  }
  return [...hosts].sort();
}

export function mergeAllowlists(...lists: readonly (readonly string[])[]): string[] {
  return normalizeAllowlistHosts(lists.flat());
}

export async function readBrowserAllowlist(path: string): Promise<BrowserAllowlistStore> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { hosts: [] };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`corrupt browser allowlist ${path}: not valid JSON`);
  }
  const value = browserAllowlistSchema.parse(parsed);
  return { hosts: normalizeAllowlistHosts(value.hosts) };
}

export function readBrowserAllowlistSync(path: string): BrowserAllowlistStore {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { hosts: [] };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`corrupt browser allowlist ${path}: not valid JSON`);
  }
  const value = browserAllowlistSchema.parse(parsed);
  return { hosts: normalizeAllowlistHosts(value.hosts) };
}

export async function writeBrowserAllowlist(path: string, store: BrowserAllowlistStore): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const normalized = { hosts: normalizeAllowlistHosts(store.hosts) };
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  await rename(tmp, path);
}

const locks = new Map<string, Promise<unknown>>();

function withLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const run = prior.then(task, task);
  locks.set(path, run.catch(() => undefined));
  return run;
}

export async function mutateBrowserAllowlist(
  path: string,
  update: (store: BrowserAllowlistStore) => BrowserAllowlistStore,
): Promise<BrowserAllowlistStore> {
  return withLock(path, async () => {
    const next = update(await readBrowserAllowlist(path));
    await writeBrowserAllowlist(path, next);
    return readBrowserAllowlist(path);
  });
}
