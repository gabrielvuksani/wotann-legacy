import { stat } from "node:fs/promises";

import { readEvents, sessionPath } from "./store";
import type { SessionEvent } from "./types";

// Cached pure projections of session logs. The cross-session surfaces (the Today feed, the
// sidebar summaries, the memory ledger, browser history) derive a value from EVERY session per
// call, which made each native poll O(total corpus) - every log re-read and re-parsed even when
// nothing changed. Session logs are append-only JSONL, so a (byte size, mtime) pair identifies
// a file's content for caching: any append grows the size, any external rewrite or truncate
// touches mtime. The steady state becomes O(changed files).
//
// The stat runs BEFORE the read on purpose: if an append races in between, the cache stores
// fresh content under a stale key, so the next call's stat mismatches and re-derives - it
// self-heals. The opposite order could serve stale content under a fresh key.

interface CachedDerivation {
  readonly size: number;
  readonly mtimeMs: number;
  readonly value: unknown;
}

// LRU-capped per space so abandoned session files cannot grow the cache forever. The cached
// VALUES are not size-capped: one held projection per file is strictly cheaper than re-parsing
// that file on every poll, which is what this replaces.
const MAX_FILES_PER_SPACE = 4_096;
const spaces = new Map<string, Map<string, CachedDerivation>>();

/** Drop every cached derivation (tests, or after a bulk session sweep). */
export function clearDerivedSessionCache(): void {
  spaces.clear();
}

/**
 * Derive a value from one session's events, cached until the log file changes. `space` names
 * the projection - use exactly one space per derive function (the cache trusts that a space
 * always derives the same shape), and keep the derive pure. A missing file derives from an
 * empty list and is never cached, so a session that appears later is picked up immediately.
 */
export async function deriveFromSession<T>(
  space: string,
  dir: string,
  id: string,
  derive: (events: readonly SessionEvent[]) => T,
): Promise<T> {
  let cache = spaces.get(space);
  if (cache === undefined) {
    cache = new Map<string, CachedDerivation>();
    spaces.set(space, cache);
  }

  const key = sessionPath(dir, id);
  let size = 0;
  let mtimeMs = 0;
  try {
    const stats = await stat(key);
    size = stats.size;
    mtimeMs = stats.mtimeMs;
  } catch {
    return derive([]); // missing or unreadable: derive empty, never poison the cache
  }

  const hit = cache.get(key);
  if (hit !== undefined && hit.size === size && hit.mtimeMs === mtimeMs) {
    cache.delete(key); // refresh recency so hot sessions stay resident
    cache.set(key, hit);
    return hit.value as T;
  }

  const value = derive(await readEvents(dir, id));
  cache.delete(key);
  cache.set(key, { size, mtimeMs, value });
  if (cache.size > MAX_FILES_PER_SPACE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return value;
}
