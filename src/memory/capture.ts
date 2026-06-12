import { z } from "zod";

import type { Message } from "../core/types";
import type { ModelProvider } from "../providers/types";
import type { MemoryKind } from "./types";

/** A memory the deterministic capturer extracted; the caller supplies `source`. */
export interface CapturedMemory {
  readonly kind: MemoryKind;
  readonly text: string;
}

export interface MemoryExtractionInput {
  readonly userText: string;
  readonly assistantText: string;
  readonly signal?: AbortSignal;
}

const modelMemorySchema = z.object({
  memories: z.array(z.object({
    kind: z.enum(["profile", "preference", "fact", "episode"]),
    text: z.string().min(1).max(260),
    evidence: z.string().min(1).max(300),
  }).strict()).max(5).default([]),
}).strict();

interface Rule {
  readonly re: RegExp;
  readonly kind: MemoryKind;
  readonly toText: (captured: string) => string;
}

/** Trim surrounding whitespace and trailing sentence punctuation, preserving inner dots. */
function tidy(s: string): string {
  return s.trim().replace(/[\s.!?,;:]+$/, "").trim();
}

function normalizedEvidence(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export function unsafeToRemember(s: string): boolean {
  return /\b(password|passcode|api\s*key|secret|token|private\s+key|recovery\s+key|credit\s+card|card\s+number|ssn|social\s+security|one[-\s]?time\s+code|2fa|mfa|auth\s+code)\b/i.test(s);
}

/**
 * One-off reply instructions and test prompts are about a single message, not the user.
 * Saving "reply with exactly 'compact'" as a durable preference poisons every later turn
 * (it rides the always-loaded profile block), so the automatic capture paths refuse them.
 */
export function ephemeralInstruction(s: string): boolean {
  return (
    /\b(?:reply|respond|answer|say)\b[^.!?\n]{0,40}\bexactly\b/i.test(s) ||
    /\bexactly the (?:word|phrase|text)\b/i.test(s) ||
    /\bthis is (?:just )?a test\b/i.test(s) ||
    /\btest (?:message|prompt)\b/i.test(s) ||
    /\bin your (?:next|first) (?:reply|response|message)\b/i.test(s)
  );
}

function evidenceText(input: { readonly userText: string; readonly assistantText: string }): string {
  return `User: ${input.userText}\nAssistant: ${input.assistantText}`;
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
    if (text.length === 0 || seen.has(key) || unsafeToRemember(text)) continue;
    seen.add(key);
    out.push({ kind: rule.kind, text });
  }
  return out;
}

export function buildMemoryExtractionMessages(input: {
  readonly userText: string;
  readonly assistantText: string;
}): readonly Message[] {
  return [
    {
      role: "system",
      content:
        "You extract private local memories for a personal assistant. Return JSON only. " +
        "Save only stable, useful facts directly supported by this completed turn. " +
        "Do not save credentials, tokens, passwords, payment numbers, government IDs, or one-time codes. " +
        "When there is nothing worth keeping, return {\"memories\":[]}.",
    },
    {
      role: "user",
      content:
        "Read the completed turn below and return this exact JSON shape:\n" +
        "{\"memories\":[{\"kind\":\"profile|preference|fact|episode\",\"text\":\"short statement about the user\",\"evidence\":\"exact quote from the turn\"}]}\n\n" +
        "Rules:\n" +
        "- evidence must be an exact quote copied from the turn.\n" +
        "- text must be phrased about the user, e.g. \"You prefer quiet hotels\".\n" +
        "- profile/preference are stable and always useful; fact/episode are specific but useful later.\n" +
        "- never save one-off reply instructions (\"reply with exactly ...\"), test messages, or anything true only for this single request.\n" +
        "- max 5 memories.\n\n" +
        evidenceText(input),
    },
  ];
}

export function parseModelMemories(content: string, turnText: string): readonly CapturedMemory[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.trim());
  } catch {
    return [];
  }
  const result = modelMemorySchema.safeParse(parsed);
  if (!result.success) return [];

  const haystack = normalizedEvidence(turnText);
  const out: CapturedMemory[] = [];
  const seen = new Set<string>();
  for (const item of result.data.memories) {
    const text = tidy(item.text);
    const evidence = tidy(item.evidence);
    const key = `${item.kind}\u0000${text.toLowerCase()}`;
    if (text.length === 0 || evidence.length === 0 || seen.has(key)) continue;
    if (unsafeToRemember(text) || unsafeToRemember(evidence)) continue;
    if (ephemeralInstruction(text) || ephemeralInstruction(evidence)) continue;
    if (!haystack.includes(normalizedEvidence(evidence))) continue;
    seen.add(key);
    out.push({ kind: item.kind, text });
  }
  return out;
}

export async function extractMemoriesWithModel(
  provider: ModelProvider,
  input: MemoryExtractionInput,
): Promise<readonly CapturedMemory[]> {
  const response = await provider.complete(
    { messages: buildMemoryExtractionMessages(input), tools: [] },
    { effort: "low", ...(input.signal ? { signal: input.signal } : {}) },
  );
  return parseModelMemories(response.content, input.userText);
}
