/**
 * What kind of thing a memory is. `profile` + `preference` are the stable
 * "what I know about you" facts that are *always* loaded into context; `fact` +
 * `episode` are recalled by relevance to the current message.
 */
export type MemoryKind = "profile" | "preference" | "fact" | "episode";

/** The always-loaded kinds - the "what I know about you" block. */
export const PROFILE_KINDS: readonly MemoryKind[] = ["profile", "preference"];

/** One durable thing the agent knows about the user. Immutable. */
export interface MemoryRecord {
  readonly id: string;
  readonly kind: MemoryKind;
  /** One fact, phrased as a short statement about the user, e.g. "Your name is Gabriel". */
  readonly text: string;
  /** Where it came from - a session id, or "user"/"agent". Provenance for the audit trail. */
  readonly source: string;
  readonly createdAt: string; // ISO-8601
}

/** A memory candidate Wotann noticed, but has not made durable until the user approves it. */
export interface MemorySuggestion {
  readonly id: string;
  readonly kind: MemoryKind;
  readonly text: string;
  readonly source: string;
  readonly createdAt: string;
}

/** What a caller supplies to save a memory; `id`/`createdAt` are assigned by the store. */
export interface MemoryInput {
  readonly kind: MemoryKind;
  readonly text: string;
  readonly source: string;
  /** Optional fixed timestamp (tests pass a stable value). */
  readonly createdAt?: string;
}

/** Mutable fields the user is allowed to correct from the memory review surface. */
export interface MemoryUpdateInput {
  readonly kind?: MemoryKind;
  readonly text?: string;
}

export interface MemoryKindCount {
  readonly kind: MemoryKind;
  readonly count: number;
}

export interface MemorySourceCount {
  readonly source: string;
  readonly count: number;
}

export interface MemoryStoreOverview {
  readonly total: number;
  readonly byKind: readonly MemoryKindCount[];
  readonly bySource: readonly MemorySourceCount[];
  readonly pendingReview: number;
  readonly pendingByKind: readonly MemoryKindCount[];
}

/**
 * Optional knobs for one search call. `queryWordVectors` carries the query's content-word
 * vectors (unit-normalized, from the on-device word-embedding dictionary); when present,
 * recall also ranks by the best query-word/memory-word similarity, so "espresso" finds the
 * coffee memory with zero lexical overlap. Computed by the caller because fetching vectors
 * is async (the Mac helper) while this store is synchronous.
 */
export interface SearchOptions {
  readonly queryWordVectors?: ReadonlyMap<string, Float32Array>;
}

/**
 * The minimal durable-memory surface the shell depends on. Search combines FTS5
 * with a zero-cost local vector fallback without changing callers. Methods are
 * synchronous - the underlying store (bun:sqlite) is.
 */
export interface MemoryStore {
  /** Save a memory (deduped on normalized kind+text); returns the stored record. */
  remember(input: MemoryInput): MemoryRecord;
  /** Relevance-ranked recall for a free-text query (BM25 + local vector + optional semantic). Safe against any input. */
  search(query: string, limit?: number, opts?: SearchOptions): readonly MemoryRecord[];
  /** Words with no dictionary entry yet (a stored out-of-vocabulary miss counts as known). */
  missingWordVectors(words: readonly string[]): readonly string[];
  /** Store unit-normalized word vectors; an empty vector records a known out-of-vocabulary word. */
  storeWordVectors(entries: ReadonlyMap<string, Float32Array>): void;
  /** Dictionary vectors for `words`; out-of-vocabulary and never-fetched words are omitted. */
  wordVectorsFor(words: readonly string[]): ReadonlyMap<string, Float32Array>;
  /** The always-loaded profile block (the `PROFILE_KINDS`), most recent first. */
  profile(limit?: number): readonly MemoryRecord[];
  /** Every memory, most recent first - for a "what do you remember about me" view. */
  all(limit?: number): readonly MemoryRecord[];
  /** Count memories and pending review candidates without materializing full rows. */
  overview(): MemoryStoreOverview;
  /** Correct a memory's kind or text while preserving provenance. Null when the id is unknown. */
  update(id: string, input: MemoryUpdateInput): MemoryRecord | null;
  /**
   * Queue a candidate for user review instead of making it durable immediately.
   * Returns null when the same durable memory already exists.
   */
  suggest(input: MemoryInput): MemorySuggestion | null;
  /** Pending candidates, newest first, for the review surface. */
  suggestions(limit?: number): readonly MemorySuggestion[];
  /** Promote one pending candidate to durable memory, removing it from review. */
  approveSuggestion(id: string): MemoryRecord | null;
  /** Drop one pending candidate without saving it. */
  dismissSuggestion(id: string): boolean;
  /** Delete memories older than the ISO cutoff; returns how many were removed. */
  pruneOlderThan(cutoffIso: string): number;
  /** Delete a memory by id; returns whether something was removed. */
  forget(id: string): boolean;
  /** Delete every memory from one provenance source; returns how many were removed. */
  forgetSource(source: string): number;
  /** Release the underlying database handle. */
  close(): void;
}
