const STOP_WORDS: ReadonlySet<string> = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "by", "for", "with",
  "from", "as", "is", "are", "was", "were", "be", "been", "being", "am",
  "i", "you", "your", "my", "me", "it", "its", "this", "that", "these", "those",
  "we", "they", "he", "she", "him", "her",
  "what", "which", "who", "whom", "when", "where", "why", "how",
  "do", "does", "did", "have", "has", "had", "will", "would", "can", "could",
  "should", "about", "into", "over", "than", "then", "so", "but", "if", "not",
  "no", "yes", "there", "here", "before", "after",
  "user", "users",
]);

const SEMANTIC_HINTS: Readonly<Record<string, readonly string[]>> = {
  coffee: ["espresso", "cortado", "caffeine"],
  expresso: ["espresso", "coffee"],
  focus: ["deep", "work", "concentrate"],
  focused: ["deep", "work", "concentrate"],
  productivity: ["focus", "work"],
  travel: ["trip", "flight", "hotel"],
  trip: ["travel", "flight", "hotel"],
  flight: ["travel", "trip"],
  visual: ["screenshot", "image", "screen"],
  vision: ["screenshot", "image", "screen"],
  screenshot: ["visual", "screen", "image"],
  browser: ["web", "page", "site"],
  web: ["browser", "page", "site"],
  reminder: ["task", "todo", "notification"],
  task: ["todo", "reminder"],
};

export interface RecallVector {
  readonly weights: ReadonlyMap<string, number>;
  readonly magnitude: number;
}

/** The content words of a text: lowercased, stop words and single characters dropped. The one
 * tokenization shared by the lexical recall vector and the semantic word-vector dictionary. */
export function contentTokens(raw: string): string[] {
  return (raw.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (term) => term.length >= 2 && !STOP_WORDS.has(term),
  );
}

const tokens = contentTokens;

function stem(token: string): string {
  if (token.length > 6 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 5 && token.endsWith("ed")) return token.slice(0, -2);
  if (token.length > 5 && token.endsWith("es")) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

function add(weights: Map<string, number>, key: string, value: number): void {
  weights.set(key, (weights.get(key) ?? 0) + value);
}

function addToken(weights: Map<string, number>, token: string, weight: number): string {
  const root = stem(token);
  add(weights, `t:${root}`, weight);
  if (token.length >= 4) {
    for (let i = 0; i <= token.length - 3; i += 1) {
      add(weights, `c:${token.slice(i, i + 3)}`, weight * 0.22);
    }
  }
  return root;
}

export function buildRecallVector(raw: string): RecallVector | null {
  const words = tokens(raw).slice(0, 80);
  if (words.length === 0) return null;

  const weights = new Map<string, number>();
  const roots = words.map((word) => {
    const root = addToken(weights, word, 1);
    for (const hint of SEMANTIC_HINTS[root] ?? SEMANTIC_HINTS[word] ?? []) {
      addToken(weights, hint, 0.48);
    }
    return root;
  });

  for (let i = 0; i < roots.length - 1; i += 1) {
    add(weights, `b:${roots[i]}_${roots[i + 1]}`, 0.75);
  }

  const magnitude = Math.sqrt([...weights.values()].reduce((sum, value) => sum + value * value, 0));
  return magnitude > 0 ? { weights, magnitude } : null;
}

export function cosineRecallScore(query: RecallVector | null, candidate: RecallVector | null): number {
  if (query === null || candidate === null) return 0;
  let dot = 0;
  for (const [key, value] of query.weights) {
    dot += value * (candidate.weights.get(key) ?? 0);
  }
  return dot / (query.magnitude * candidate.magnitude);
}

export function vectorRecallScore(query: string, candidate: string): number {
  return cosineRecallScore(buildRecallVector(query), buildRecallVector(candidate));
}
