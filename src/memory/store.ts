import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

import { PROFILE_KINDS } from "./types";
import type { MemoryInput, MemoryKind, MemoryRecord, MemoryStore, MemorySuggestion, SearchOptions } from "./types";
import { buildRecallVector, contentTokens, cosineRecallScore } from "./vector";
import type { RecallVector } from "./vector";

const DEFAULT_SEARCH_LIMIT = 6;
const DEFAULT_PROFILE_LIMIT = 24;
const VECTOR_CANDIDATE_LIMIT = 1000;
const VECTOR_MIN_SCORE = 0.20;
const VECTOR_SCORE_WEIGHT = 0.65;
// Absolute bm25 saturation: score = m/(m+K). The old best-relative ratio flattened real
// relevance gaps - one strong hit made five weak ones look like near-ties.
const BM25_SATURATION = 2.5;
// A fresh correction should beat a stale near-tie ("I switched to oat milk last week"),
// without recency ever outranking genuinely better relevance. Applied only to matched rows.
const RECENCY_WEIGHT = 0.15;
const RECENCY_HALF_LIFE_DAYS = 30;
// Real semantic recall: the best query-word/memory-word cosine in the on-device word-vector
// space (MaxSim - one strong pair like espresso~coffee IS the match; averaging buried it,
// live-probed at 0.64 for true pairs vs <=0.4 noise). Below the floor contributes nothing;
// above it, the score scales into the weight. Both are judgment calls from the live probes.
const SEMANTIC_MIN_SIM = 0.45;
const SEMANTIC_SCORE_WEIGHT = 0.6;

/** A stored blob back to floats. Copied to a fresh buffer: SQLite's view may be unaligned. */
function blobToVector(blob: Uint8Array): Float32Array {
  const copy = new Uint8Array(blob);
  return new Float32Array(copy.buffer);
}

/** The best query-word/memory-word dot product (vectors are unit-normalized at fetch time).
 * Pairs of mismatched dimensions (e.g. hand-built test vectors meeting a model upgrade) are
 * skipped rather than compared. */
function maxWordSim(queryVectors: readonly Float32Array[], rowVectors: readonly Float32Array[]): number {
  let best = 0;
  for (const q of queryVectors) {
    for (const r of rowVectors) {
      if (q.length !== r.length) continue;
      let dot = 0;
      for (let i = 0; i < q.length; i += 1) dot += q[i]! * r[i]!;
      if (dot > best) best = dot;
    }
  }
  return best;
}

function recencyBonus(createdAt: string, nowMs: number): number {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return 0;
  const ageDays = Math.max(0, nowMs - created) / 86_400_000;
  return RECENCY_WEIGHT * Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);
}

/**
 * Schema: a normal `memories` table (the source of truth, with a real primary key
 * for dedupe + provenance) and an external-content FTS5 index kept in sync by
 * triggers. This is the textbook SQLite full-text pattern - re-derived thin, instead
 * of porting wotann's 4,665-line monolith, while satisfying the same search surface.
 */
const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS memories (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     source TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS memories_kind ON memories(kind, created_at)`,
  `CREATE TABLE IF NOT EXISTS memory_suggestions (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     source TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS memory_suggestions_created ON memory_suggestions(created_at)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
     text, content='memories', content_rowid='rowid', tokenize='porter unicode61'
   )`,
  `CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
     INSERT INTO memories_fts(rowid, text) VALUES (new.rowid, new.text);
   END`,
  `CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
     INSERT INTO memories_fts(memories_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
   END`,
  `CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
     INSERT INTO memories_fts(memories_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
     INSERT INTO memories_fts(rowid, text) VALUES (new.rowid, new.text);
   END`,
  // The word-vector dictionary for semantic recall: one row per WORD (shared by every memory,
  // so there is no per-row staleness), unit-normalized float32 little-endian blobs. An EMPTY
  // blob records a known out-of-vocabulary word so it is never asked of the helper again.
  `CREATE TABLE IF NOT EXISTS memory_word_vectors (
     word TEXT PRIMARY KEY,
     vector BLOB NOT NULL
   )`,
];

interface Row {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly source: string;
  readonly created_at: string;
}

interface FtsRow extends Row {
  readonly rank: number;
}

interface SuggestionRow {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly source: string;
  readonly created_at: string;
}

interface CountRow {
  readonly count: number;
}

interface KindCountRow extends CountRow {
  readonly kind: string;
}

interface SourceCountRow extends CountRow {
  readonly source: string;
}

function toRecord(row: Row): MemoryRecord {
  return {
    id: row.id,
    kind: row.kind as MemoryKind,
    text: row.text,
    source: row.source,
    createdAt: row.created_at,
  };
}

function toSuggestion(row: SuggestionRow): MemorySuggestion {
  return {
    id: row.id,
    kind: row.kind as MemoryKind,
    text: row.text,
    source: row.source,
    createdAt: row.created_at,
  };
}

/**
 * Common function words carry no recall signal. Including them would make almost
 * every message match almost every memory (everything contains "the"), so we drop
 * them - together with single characters - before building the query.
 */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "by", "for", "with",
  "from", "as", "is", "are", "was", "were", "be", "been", "being", "am",
  "i", "you", "your", "my", "me", "it", "its", "this", "that", "these", "those",
  "we", "they", "he", "she", "him", "her",
  "what", "which", "who", "whom", "when", "where", "why", "how",
  "do", "does", "did", "have", "has", "had", "will", "would", "can", "could",
  "should", "about", "into", "over", "than", "then", "so", "but", "if", "not",
  "no", "yes", "there", "here",
  // "user"/"users" carry no signal here - they are just how the model refers to the person.
  "user", "users",
]);

/** The meaningful tokens of a string: lowercased words, with stop words and single chars removed. */
function meaningfulTokens(raw: string): string[] {
  return (raw.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (term) => term.length >= 2 && !STOP_WORDS.has(term),
  );
}

/** A normalized key for near-duplicate detection: the sorted set of meaningful tokens. */
function tokenKey(raw: string): string {
  return [...new Set(meaningfulTokens(raw))].sort().join(" ");
}

/**
 * Collapse near-duplicate memories already in the store - same kind, identical
 * meaningful-token set - keeping the earliest. This self-heals data written before
 * write-time dedup existed; once a store is clean it finds nothing and is a no-op.
 */
function compactDuplicates(db: Database): void {
  const rows = db
    .query<Row, []>("SELECT id, kind, text, source, created_at FROM memories ORDER BY created_at ASC, rowid ASC")
    .all();
  const kept = new Set<string>();
  const del = db.query<Row, [string]>("DELETE FROM memories WHERE id = ?");
  for (const row of rows) {
    const key = tokenKey(row.text);
    if (key.length === 0) continue;
    const groupKey = `${row.kind}\u0000${key}`;
    if (kept.has(groupKey)) del.run(row.id);
    else kept.add(groupKey);
  }
}

/**
 * Turn arbitrary user/model text into a safe FTS5 MATCH expression: the OR of its
 * meaningful word tokens (stop words and single characters removed). This both
 * neutralises FTS5 operator characters (`"`, `*`, `(`, `:`...) that would otherwise
 * raise `fts5: syntax error`, and keeps recall relevant. Returns null when nothing
 * meaningful remains so the caller can skip the query entirely.
 */
export function toMatchQuery(raw: string): string | null {
  const terms = meaningfulTokens(raw);
  if (terms.length === 0) return null;
  return [...new Set(terms)].slice(0, 32).join(" OR ");
}

const PROFILE_PLACEHOLDERS = PROFILE_KINDS.map(() => "?").join(", ");

/** Open (creating if needed) a durable memory store backed by a SQLite file. */
export function openMemoryStore(path: string): MemoryStore {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA busy_timeout = 5000");
  for (const stmt of SCHEMA_STATEMENTS) db.run(stmt);
  // One-time self-heal for stores written before write-time dedup existed; the user_version stamp
  // keeps every later open from rescanning the whole table.
  const healed = (db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0) >= 1;
  if (!healed) {
    compactDuplicates(db);
    db.run("PRAGMA user_version = 1");
  }

  const findDup = db.query<{ id: string }, [string, string]>(
    "SELECT id FROM memories WHERE kind = ? AND text = ? LIMIT 1",
  );
  const findSuggestionDup = db.query<{ id: string }, [string, string]>(
    "SELECT id FROM memory_suggestions WHERE kind = ? AND text = ? LIMIT 1",
  );
  const getById = db.query<Row, [string]>(
    "SELECT id, kind, text, source, created_at FROM memories WHERE id = ?",
  );
  const getSuggestionById = db.query<SuggestionRow, [string]>(
    "SELECT id, kind, text, source, created_at FROM memory_suggestions WHERE id = ?",
  );
  const insert = db.query<Row, [string, string, string, string, string]>(
    "INSERT INTO memories (id, kind, text, source, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  const insertSuggestion = db.query<SuggestionRow, [string, string, string, string, string]>(
    "INSERT INTO memory_suggestions (id, kind, text, source, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  const update = db.query<Row, [string, string, string]>(
    "UPDATE memories SET kind = ?, text = ? WHERE id = ?",
  );
  const exists = db.query<{ one: number }, [string]>("SELECT 1 AS one FROM memories WHERE id = ? LIMIT 1");
  const remove = db.query<Row, [string]>("DELETE FROM memories WHERE id = ?");
  const removeSuggestion = db.query<SuggestionRow, [string]>("DELETE FROM memory_suggestions WHERE id = ?");
  const countSource = db.query<{ count: number }, [string]>("SELECT COUNT(*) AS count FROM memories WHERE source = ?");
  const removeSource = db.query<Row, [string]>("DELETE FROM memories WHERE source = ?");
  const countPrunable = db.query<{ count: number }, [string]>("SELECT COUNT(*) AS count FROM memories WHERE created_at < ?");
  const pruneOlder = db.query<Row, [string]>("DELETE FROM memories WHERE created_at < ?");
  const searchStmt = db.query<FtsRow, [string, number]>(
    `SELECT m.id, m.kind, m.text, m.source, m.created_at, bm25(memories_fts) AS rank
       FROM memories_fts f JOIN memories m ON m.rowid = f.rowid
      WHERE memories_fts MATCH ?
      ORDER BY rank LIMIT ?`,
  );
  const vectorCandidateStmt = db.query<Row, [number]>(
    `SELECT id, kind, text, source, created_at FROM memories
      ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  );
  const profileStmt = db.query<Row, (string | number)[]>(
    `SELECT id, kind, text, source, created_at FROM memories
      WHERE kind IN (${PROFILE_PLACEHOLDERS})
      ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  );
  const allStmt = db.query<Row, [number]>(
    `SELECT id, kind, text, source, created_at FROM memories
      ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  );
  const allSuggestionsStmt = db.query<SuggestionRow, [number]>(
    `SELECT id, kind, text, source, created_at FROM memory_suggestions
      ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  );
  const memoryTotalStmt = db.query<CountRow, []>("SELECT COUNT(*) AS count FROM memories");
  const memoryKindCountsStmt = db.query<KindCountRow, []>(
    "SELECT kind, COUNT(*) AS count FROM memories GROUP BY kind ORDER BY kind",
  );
  const memorySourceCountsStmt = db.query<SourceCountRow, []>(
    "SELECT source, COUNT(*) AS count FROM memories GROUP BY source ORDER BY source",
  );
  const suggestionTotalStmt = db.query<CountRow, []>("SELECT COUNT(*) AS count FROM memory_suggestions");
  const suggestionKindCountsStmt = db.query<KindCountRow, []>(
    "SELECT kind, COUNT(*) AS count FROM memory_suggestions GROUP BY kind ORDER BY kind",
  );

  function findDurableDuplicate(input: MemoryInput): MemoryRecord | null {
    const dup = findDup.get(input.kind, input.text);
    if (dup !== null) {
      const existing = getById.get(dup.id);
      if (existing !== null) return toRecord(existing);
    }
    const key = tokenKey(input.text);
    const match = toMatchQuery(input.text);
    if (key.length > 0 && match !== null) {
      for (const row of searchStmt.all(match, 8)) {
        if (row.kind === input.kind && tokenKey(row.text) === key) return toRecord(row);
      }
    }
    return null;
  }

  function findSuggestionDuplicate(input: MemoryInput): MemorySuggestion | null {
    const dup = findSuggestionDup.get(input.kind, input.text);
    if (dup !== null) {
      const existing = getSuggestionById.get(dup.id);
      if (existing !== null) return toSuggestion(existing);
    }
    const key = tokenKey(input.text);
    if (key.length === 0) return null;
    for (const row of allSuggestionsStmt.all(100)) {
      if (row.kind === input.kind && tokenKey(row.text) === key) return toSuggestion(row);
    }
    return null;
  }

  // Recall vectors are pure functions of a row's text; recomputing them for up to 1000
  // candidates on EVERY search was the hot spot of recall. Keyed by id, validated by text,
  // so an update() rewrite recomputes and a forgotten row just leaves a tiny dead entry.
  const rowVectors = new Map<string, { text: string; vector: RecallVector | null }>();

  function cachedRowVector(id: string, text: string): RecallVector | null {
    const cached = rowVectors.get(id);
    if (cached !== undefined && cached.text === text) return cached.vector;
    const vector = buildRecallVector(text);
    rowVectors.set(id, { text, vector });
    return vector;
  }

  // The word-vector dictionary, cached in memory as it is touched. null = a known
  // out-of-vocabulary word (stored as an empty blob); absent = never asked.
  const selectWordVector = db.query<{ vector: Uint8Array }, [string]>(
    "SELECT vector FROM memory_word_vectors WHERE word = ?",
  );
  const upsertWordVector = db.query<Row, [string, Uint8Array]>(
    "INSERT OR REPLACE INTO memory_word_vectors (word, vector) VALUES (?, ?)",
  );
  const wordVectorCache = new Map<string, Float32Array | null>();

  function loadWordVector(word: string): Float32Array | null | undefined {
    if (wordVectorCache.has(word)) return wordVectorCache.get(word);
    const row = selectWordVector.get(word);
    if (row === null) return undefined; // never asked
    const vector = row.vector.byteLength === 0 ? null : blobToVector(row.vector);
    wordVectorCache.set(word, vector);
    return vector;
  }

  // Per-row word vectors for the semantic pass, keyed by id and validated by text. Cleared
  // when new dictionary entries land, because a row may then gain vectors it lacked.
  const rowWordVectors = new Map<string, { text: string; vectors: readonly Float32Array[] }>();

  function cachedRowWordVectors(id: string, text: string): readonly Float32Array[] {
    const cached = rowWordVectors.get(id);
    if (cached !== undefined && cached.text === text) return cached.vectors;
    const vectors: Float32Array[] = [];
    for (const word of new Set(contentTokens(text))) {
      const vector = loadWordVector(word);
      if (vector !== null && vector !== undefined) vectors.push(vector);
    }
    rowWordVectors.set(id, { text, vectors });
    return vectors;
  }

  function writeMemory(input: MemoryInput): MemoryRecord {
    // Near-duplicate: same kind + identical meaningful-token set is the same fact in
    // different words (e.g. the model's "The user's name is Gabriel." vs the
    // auto-capture backstop's "Your name is Gabriel"). Keep the one already stored.
    const duplicate = findDurableDuplicate(input);
    if (duplicate !== null) return duplicate;
    const record: MemoryRecord = {
      id: randomUUID(),
      kind: input.kind,
      text: input.text,
      source: input.source,
      createdAt: input.createdAt ?? new Date().toISOString(),
    };
    insert.run(record.id, record.kind, record.text, record.source, record.createdAt);
    return record;
  }

  return {
    remember(input: MemoryInput): MemoryRecord {
      return writeMemory(input);
    },

    search(query: string, limit = DEFAULT_SEARCH_LIMIT, opts?: SearchOptions): readonly MemoryRecord[] {
      const match = toMatchQuery(query);
      const queryWordVectors = [...(opts?.queryWordVectors?.values() ?? [])].filter((v) => v.length > 0);
      if (match === null && queryWordVectors.length === 0) return [];

      const ranked = new Map<string, { row: Row; score: number }>();
      if (match !== null) {
        const ftsRows = searchStmt.all(match, Math.max(limit * 4, limit));
        // bm25 magnitudes (lower = better, typically negative) on a saturating absolute scale,
        // so a lone strong match does not inflate weak runners-up into apparent near-ties.
        for (const row of ftsRows) {
          const magnitude = Math.max(-row.rank, 0);
          ranked.set(row.id, { row, score: magnitude / (magnitude + BM25_SATURATION) });
        }
      }

      const queryVector = buildRecallVector(query);
      for (const row of vectorCandidateStmt.all(VECTOR_CANDIDATE_LIMIT)) {
        const vectorScore = cosineRecallScore(queryVector, cachedRowVector(row.id, row.text));
        if (vectorScore < VECTOR_MIN_SCORE) continue;
        const existing = ranked.get(row.id);
        ranked.set(row.id, {
          row,
          score: (existing?.score ?? 0) + vectorScore * VECTOR_SCORE_WEIGHT,
        });
      }

      // The semantic pass: MaxSim over unit word vectors. One strong pair (espresso~coffee)
      // IS the match for short factual memories; below the floor the pair is treated as noise.
      if (queryWordVectors.length > 0) {
        for (const row of vectorCandidateStmt.all(VECTOR_CANDIDATE_LIMIT)) {
          const sim = maxWordSim(queryWordVectors, cachedRowWordVectors(row.id, row.text));
          if (sim < SEMANTIC_MIN_SIM) continue;
          const semantic = ((sim - SEMANTIC_MIN_SIM) / (1 - SEMANTIC_MIN_SIM)) * SEMANTIC_SCORE_WEIGHT;
          const existing = ranked.get(row.id);
          ranked.set(row.id, { row, score: (existing?.score ?? 0) + semantic });
        }
      }

      const nowMs = Date.now();
      return [...ranked.values()]
        .map((entry) => ({ row: entry.row, score: entry.score + recencyBonus(entry.row.created_at, nowMs) }))
        .sort((a, b) => b.score - a.score || b.row.created_at.localeCompare(a.row.created_at))
        .slice(0, limit)
        .map(({ row }) => toRecord(row));
    },

    missingWordVectors(words: readonly string[]): readonly string[] {
      return [...new Set(words)].filter((word) => loadWordVector(word) === undefined);
    },

    storeWordVectors(entries: ReadonlyMap<string, Float32Array>): void {
      for (const [word, vector] of entries) {
        upsertWordVector.run(word, new Uint8Array(vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength)));
        wordVectorCache.set(word, vector.length === 0 ? null : vector);
      }
      // New dictionary words may give rows vectors they lacked when first scored.
      if (entries.size > 0) rowWordVectors.clear();
    },

    wordVectorsFor(words: readonly string[]): ReadonlyMap<string, Float32Array> {
      const found = new Map<string, Float32Array>();
      for (const word of new Set(words)) {
        const vector = loadWordVector(word);
        if (vector !== null && vector !== undefined) found.set(word, vector);
      }
      return found;
    },

    profile(limit = DEFAULT_PROFILE_LIMIT): readonly MemoryRecord[] {
      return profileStmt.all(...PROFILE_KINDS, limit).map(toRecord);
    },

    all(limit = 200): readonly MemoryRecord[] {
      return allStmt.all(limit).map(toRecord);
    },

    overview() {
      return {
        total: memoryTotalStmt.get()?.count ?? 0,
        byKind: memoryKindCountsStmt.all().map((row) => ({ kind: row.kind as MemoryKind, count: row.count })),
        bySource: memorySourceCountsStmt.all().map((row) => ({ source: row.source, count: row.count })),
        pendingReview: suggestionTotalStmt.get()?.count ?? 0,
        pendingByKind: suggestionKindCountsStmt.all().map((row) => ({
          kind: row.kind as MemoryKind,
          count: row.count,
        })),
      };
    },

    update(id, input): MemoryRecord | null {
      const existing = getById.get(id);
      if (existing === null) return null;
      const next: MemoryInput = {
        kind: (input.kind ?? existing.kind) as MemoryKind,
        text: input.text ?? existing.text,
        source: existing.source,
      };
      // Editing one memory into the wording of another merges them, the same dedup
      // remember/suggest enforce - never two phrasings of one fact.
      const duplicate = findDurableDuplicate(next);
      if (duplicate !== null && duplicate.id !== id) {
        remove.run(id);
        return duplicate;
      }
      update.run(next.kind, next.text, id);
      const row = getById.get(id);
      return row === null ? null : toRecord(row);
    },

    suggest(input: MemoryInput): MemorySuggestion | null {
      if (findDurableDuplicate(input) !== null) return null;
      const duplicate = findSuggestionDuplicate(input);
      if (duplicate !== null) return duplicate;
      const suggestion: MemorySuggestion = {
        id: randomUUID(),
        kind: input.kind,
        text: input.text,
        source: input.source,
        createdAt: input.createdAt ?? new Date().toISOString(),
      };
      insertSuggestion.run(suggestion.id, suggestion.kind, suggestion.text, suggestion.source, suggestion.createdAt);
      return suggestion;
    },

    suggestions(limit = 100): readonly MemorySuggestion[] {
      return allSuggestionsStmt.all(limit).map(toSuggestion);
    },

    approveSuggestion(id: string): MemoryRecord | null {
      const suggestion = getSuggestionById.get(id);
      if (suggestion === null) return null;
      const record = writeMemory({
        kind: suggestion.kind as MemoryKind,
        text: suggestion.text,
        source: suggestion.source,
        createdAt: suggestion.created_at,
      });
      removeSuggestion.run(id);
      return record;
    },

    dismissSuggestion(id: string): boolean {
      if (getSuggestionById.get(id) === null) return false;
      removeSuggestion.run(id);
      return true;
    },

    pruneOlderThan(cutoffIso: string): number {
      const count = countPrunable.get(cutoffIso)?.count ?? 0;
      pruneOlder.run(cutoffIso);
      return count;
    },

    forget(id: string): boolean {
      if (exists.get(id) === null) return false;
      remove.run(id);
      return true;
    },

    forgetSource(source: string): number {
      const count = countSource.get(source)?.count ?? 0;
      removeSource.run(source);
      return count;
    },

    close(): void {
      db.close();
    },
  };
}
