import type { MemoryKind } from "./types";

/** A memory the deterministic capturer extracted; the caller supplies `source`. */
export interface CapturedMemory {
  readonly kind: MemoryKind;
  readonly text: string;
}

interface Rule {
  readonly re: RegExp;
  readonly kind: MemoryKind;
  readonly toText: (captured: string) => string;
}

/** Trim surrounding whitespace and trailing sentence punctuation, preserving inner dots. */
function tidy(s: string): string {
  return s.trim().replace(/[\s.!?,;:]+$/, "").trim();
}

/**
 * High-precision rules only. We capture explicit "remember that/to ..." requests and
 * unambiguous name/location statements - and deliberately nothing fuzzy. Inventing a
 * memory from "I like to think..." would erode trust faster than missing one does, and
 * the model's own `remember` tool already handles the softer cases.
 */
const RULES: readonly Rule[] = [
  {
    re: /\b(?:remember|note|keep in mind|don'?t forget)\s+(?:that|to)\s+(.{3,200})/i,
    kind: "fact",
    toText: tidy,
  },
  {
    re: /\bmy name is\s+([A-Za-z][A-Za-z'’-]{1,40})/i,
    kind: "profile",
    toText: (c) => `Your name is ${tidy(c)}`,
  },
  {
    // Title-cased place name (1-3 words) so we stop at lowercase filler ("...these days").
    re: /\b[Ii] (?:live|am based|reside) in\s+([A-Z][a-z'’-]+(?:\s+[A-Z][a-z'’-]+){0,2})/,
    kind: "profile",
    toText: (c) => `You live in ${tidy(c)}`,
  },
];

/**
 * Deterministically extract durable facts from a user message - a conservative
 * backstop so an explicit "remember X" (or a clear name/location) is never lost even
 * if the model neglects to call the remember tool. Pure: text in, candidates out;
 * the store dedupes against what the model may already have saved.
 */
export function extractMemories(userText: string): readonly CapturedMemory[] {
  const out: CapturedMemory[] = [];
  const seen = new Set<string>();
  for (const rule of RULES) {
    const captured = userText.match(rule.re)?.[1];
    if (captured === undefined) continue;
    const text = rule.toText(captured);
    const key = text.toLowerCase();
    if (text.length === 0 || seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: rule.kind, text });
  }
  return out;
}
