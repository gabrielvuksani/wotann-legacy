import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { DISPATCHER_FILE, PROJECT_ROOT, renderDispatcher } from "./dispatcher";

const SRC = join(PROJECT_ROOT, "src");
const SCRIPTS = join(PROJECT_ROOT, "scripts");

export interface CheckResult {
  readonly name: string;
  readonly violations: readonly string[];
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested directly)
// ---------------------------------------------------------------------------

export const PROVIDER_NAMES = [
  "openai",
  "anthropic",
  "claude",
  "gpt",
  "gemini",
  "ollama",
  "mistral",
  "llama",
  "cohere",
  "grok",
  "deepseek",
  "qwen",
] as const;

export function countLines(text: string): number {
  return text.split("\n").length;
}

/** Return any banned provider brand names appearing as whole words in the text. */
export function scanProviderNames(text: string): string[] {
  const lower = text.toLowerCase();
  return PROVIDER_NAMES.filter((name) => new RegExp(`\\b${name}\\b`).test(lower));
}

/** Extract the module specifiers of all import/export-from and side-effect imports. */
export function extractImportSpecs(text: string): string[] {
  const specs: string[] = [];
  const fromRe = /(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']/g;
  const sideRe = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;
  for (const m of text.matchAll(fromRe)) if (m[1]) specs.push(m[1]);
  for (const m of text.matchAll(sideRe)) if (m[1]) specs.push(m[1]);
  return specs;
}

// ---------------------------------------------------------------------------
// Filesystem helpers
// ---------------------------------------------------------------------------

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile() && p.endsWith(".ts")) out.push(p);
  }
  return out;
}

const rel = (p: string): string => relative(PROJECT_ROOT, p);
const isTest = (p: string): boolean => p.endsWith(".test.ts");
const isGenerated = (p: string): boolean => p.endsWith(".generated.ts");

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** D2: no source file exceeds the line budget. */
export function checkFileSize(maxLines = 800): CheckResult {
  const violations: string[] = [];
  for (const file of [...walk(SRC), ...walk(SCRIPTS)]) {
    const lines = countLines(readFileSync(file, "utf8"));
    if (lines > maxLines) violations.push(`${rel(file)}: ${lines} lines (max ${maxLines})`);
  }
  return { name: "file-size", violations };
}

/** D1: nothing under src/core names a model provider. */
export function checkCorePurity(): CheckResult {
  const violations: string[] = [];
  for (const file of walk(join(SRC, "core"))) {
    if (isTest(file)) continue;
    for (const name of scanProviderNames(readFileSync(file, "utf8"))) {
      violations.push(`${rel(file)} names provider "${name}" — core must be provider-neutral`);
    }
  }
  return { name: "core-purity", violations };
}

const ENTRY_POINTS = ["src/index.ts", "src/cli/chat.ts", "src/cli/remote.ts", "src/daemon/main.ts"].map((p) =>
  join(PROJECT_ROOT, p),
);

function resolveImport(importer: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null; // external package
  const base = resolve(dirname(importer), spec);
  for (const candidate of [`${base}.ts`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** D3: every non-entry, non-generated module is imported by a production module. */
export function checkWired(): CheckResult {
  const production = walk(SRC).filter((f) => !isTest(f));
  const imported = new Set<string>();
  for (const file of production) {
    for (const spec of extractImportSpecs(readFileSync(file, "utf8"))) {
      const target = resolveImport(file, spec);
      if (target) imported.add(target);
    }
  }
  const violations: string[] = [];
  for (const file of production) {
    if (isGenerated(file) || ENTRY_POINTS.includes(file)) continue;
    if (!imported.has(file)) violations.push(`${rel(file)} is never imported — wire it or delete it`);
  }
  return { name: "wired-or-deleted", violations };
}

/** D4: the committed generated dispatcher matches a fresh render. */
export function checkDispatcher(): CheckResult {
  const expected = renderDispatcher();
  const actual = existsSync(DISPATCHER_FILE) ? readFileSync(DISPATCHER_FILE, "utf8") : "";
  return {
    name: "dispatcher",
    violations: expected === actual ? [] : ["src/rpc/dispatcher.generated.ts is stale — run `bun run gen`"],
  };
}

/** The decision lock exists and every enforced-by names a guard script that exists. */
export function checkDecisionLock(): CheckResult {
  const violations: string[] = [];
  const lockPath = join(PROJECT_ROOT, "DECISIONS.lock.md");
  if (!existsSync(lockPath)) return { name: "decision-lock", violations: ["DECISIONS.lock.md is missing"] };

  const text = readFileSync(lockPath, "utf8");
  // Only the list-item directive form counts (so the word in prose, e.g. `enforced-by:`, is ignored).
  const guards = [...text.matchAll(/^\s*-\s*enforced-by:\s*(\S+)/gm)]
    .map((m) => m[1])
    .filter((g): g is string => Boolean(g));
  if (guards.length === 0) violations.push("DECISIONS.lock.md declares no enforced invariants");
  for (const guard of guards) {
    if (!existsSync(join(SCRIPTS, `${guard}.ts`))) {
      violations.push(`DECISIONS.lock.md references missing guard: scripts/${guard}.ts`);
    }
  }
  return { name: "decision-lock", violations };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export function allChecks(): CheckResult[] {
  return [checkFileSize(), checkCorePurity(), checkWired(), checkDispatcher(), checkDecisionLock()];
}

/** Print results; return the total violation count (0 = healthy). */
export function reportChecks(results: readonly CheckResult[]): number {
  let total = 0;
  for (const r of results) {
    if (r.violations.length === 0) {
      console.log(`  ok   ${r.name}`);
    } else {
      total += r.violations.length;
      console.error(`  FAIL ${r.name}`);
      for (const v of r.violations) console.error(`         ${v}`);
    }
  }
  console.log(total === 0 ? "immune system: all checks passed" : `immune system: ${total} violation(s)`);
  return total;
}
