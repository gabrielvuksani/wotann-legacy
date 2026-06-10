import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

import { PROFILE_KINDS } from "./types";
import type { MemoryInput, MemoryKind, MemoryRecord, MemoryStore, MemorySuggestion } from "./types";
import { buildRecallVector, cosineRecallScore } from "./vector";

const DEFAULT_SEARCH_LIMIT = 6;
const DEFAULT_PROFILE_LIMIT = 24;
const VECTOR_CANDIDATE_LIMIT = 1000;
const VECTOR_MIN_SCORE = 0.20;
const VECTOR_SCORE_WEIGHT = 0.65;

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

    search(query: string, limit = DEFAULT_SEARCH_LIMIT): readonly MemoryRecord[] {
      const match = toMatchQuery(query);
      if (match === null) return [];

      const ranked = new Map<string, { row: Row; score: number }>();
      const ftsRows = searchStmt.all(match, Math.max(limit * 4, limit));
      // bm25 magnitudes (lower = better, typically negative), normalized so the best match scores 1
      // and a distant second scores like one - positional rank flattened real relevance gaps.
      let best = 0;
      for (const row of ftsRows) best = Math.max(best, -row.rank);
      for (const row of ftsRows) {
        const score = best > 0 ? Math.max(-row.rank, 0) / best : 1;
        ranked.set(row.id, { row, score });
      }

      const queryVector = buildRecallVector(query);
      for (const row of vectorCandidateStmt.all(VECTOR_CANDIDATE_LIMIT)) {
        const vectorScore = cosineRecallScore(queryVector, buildRecallVector(row.text));
        if (vectorScore < VECTOR_MIN_SCORE) continue;
        const existing = ranked.get(row.id);
        ranked.set(row.id, {
          row,
          score: (existing?.score ?? 0) + vectorScore * VECTOR_SCORE_WEIGHT,
        });
      }

      return [...ranked.values()]
        .sort((a, b) => b.score - a.score || b.row.created_at.localeCompare(a.row.created_at))
        .slice(0, limit)
        .map(({ row }) => toRecord(row));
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
