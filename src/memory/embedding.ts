import { desktopAvailable, runCu } from "../tools/macos/computer-use";
import { contentTokens } from "./vector";
import type { MemoryStore } from "./types";

// Real semantic recall rides a WORD-VECTOR DICTIONARY: one vector per content word, fetched
// from the Mac's on-device embedding model (the wotann-cu helper's embed_words command) and
// cached in the memory store forever - a word's vector never changes, so the dictionary is
// append-only and shared by every memory. Recall then scores by the best query-word/memory-
// word pair (MaxSim), which live probing showed is where the meaning lives (espresso~coffee
// 0.64 vs noise <=0.4; sentence-level encodings inverted or buried that margin).
//
// Absent the helper (tests, other platforms), everything here degrades to "no semantic
// signal" and recall stays purely lexical - no fabricated vectors, no errors.

const MAX_QUERY_WORDS = 24;
// The helper accepts 512 words per call; one bounded fetch per turn keeps latency flat while
// the dictionary backfills organically (a few turns cover any realistic store).
const MAX_FETCH_WORDS = 256;
const DICTIONARY_SCAN_ROWS = 400;

/** Fetch unit-normalized vectors for `words` from the on-device model. An out-of-vocabulary
 * word maps to an EMPTY vector (the store records the miss so it is never asked again).
 * Null when the helper is missing or failed - the caller treats that turn as lexical-only. */
export async function fetchWordVectors(
  words: readonly string[],
): Promise<ReadonlyMap<string, Float32Array> | null> {
  if (words.length === 0) return new Map();
  if (!desktopAvailable()) return null;
  const result = await runCu({ cmd: "embed_words", words: [...words] });
  if (!result.ok || !Array.isArray(result.vectors)) return null;
  const fetched = new Map<string, Float32Array>();
  words.forEach((word, index) => {
    const raw = result.vectors?.[index];
    if (!Array.isArray(raw)) return;
    fetched.set(word, unitVector(raw));
  });
  return fetched;
}

function unitVector(raw: readonly number[]): Float32Array {
  if (raw.length === 0) return new Float32Array(0);
  let magnitude = 0;
  for (const value of raw) magnitude += value * value;
  magnitude = Math.sqrt(magnitude);
  if (magnitude === 0) return new Float32Array(0);
  const vector = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) vector[i] = raw[i]! / magnitude;
  return vector;
}

/**
 * One call per turn: top up the dictionary (the query's words plus any memory words it does
 * not know yet - the organic backfill) and return the query's word vectors for the search
 * blend. Undefined when the helper is unavailable or no query word is in vocabulary, which
 * tells the caller this turn's recall is lexical-only.
 */
export async function syncRecallWordVectors(
  store: MemoryStore,
  queryText: string,
): Promise<ReadonlyMap<string, Float32Array> | undefined> {
  if (!desktopAvailable()) return undefined;
  const queryWords = [...new Set(contentTokens(queryText))].slice(0, MAX_QUERY_WORDS);
  const memoryWords = store.all(DICTIONARY_SCAN_ROWS).flatMap((record) => contentTokens(record.text));
  const missing = store.missingWordVectors([...queryWords, ...memoryWords]).slice(0, MAX_FETCH_WORDS);
  if (missing.length > 0) {
    const fetched = await fetchWordVectors(missing);
    if (fetched !== null) store.storeWordVectors(fetched);
  }
  const queryVectors = store.wordVectorsFor(queryWords);
  return queryVectors.size > 0 ? queryVectors : undefined;
}
