import type { TargetCandidate } from "./perception";

export type BrowserTextMatchTarget = TargetCandidate;

export interface BrowserTextMatch {
  readonly index: number;
  readonly excerpt: string;
  readonly target?: BrowserTextMatchTarget;
}

export interface BrowserFindTextOptions {
  readonly limit?: number;
  readonly contextChars?: number;
  readonly scrollTo?: number;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function nextBoundary(text: string, start: number, before: number): number {
  if (start === 0) return 0;
  for (let i = start; i < before; i += 1) {
    if (/\s/.test(text[i] ?? "")) return i + 1;
  }
  return start;
}

function endBoundary(text: string, after: number, end: number): number {
  if (end >= text.length) return text.length;
  for (let i = end; i < text.length && i <= end + 40; i += 1) {
    if (/\s/.test(text[i] ?? "")) return i;
  }
  for (let i = end - 1; i > after; i -= 1) {
    if (/\s/.test(text[i] ?? "")) return i;
  }
  return end;
}

export function findTextMatches(
  text: string,
  query: string,
  opts: BrowserFindTextOptions = {},
): readonly BrowserTextMatch[] {
  const needle = query.trim();
  if (needle.length === 0) return [];

  const limit = clampInt(opts.limit, 10, 1, 50);
  const contextChars = clampInt(opts.contextChars, 80, 20, 240);
  const haystack = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const matches: BrowserTextMatch[] = [];
  let from = 0;

  while (matches.length < limit) {
    const at = haystack.indexOf(lowerNeedle, from);
    if (at === -1) break;
    const start = nextBoundary(text, Math.max(0, at - contextChars), at);
    const end = endBoundary(text, at + needle.length, Math.min(text.length, at + needle.length + contextChars));
    const prefix = start > 0 ? "... " : "";
    const suffix = end < text.length ? " ..." : "";
    matches.push({ index: at, excerpt: `${prefix}${collapse(text.slice(start, end))}${suffix}` });
    from = at + Math.max(needle.length, 1);
  }

  return matches;
}
