/**
 * dogfood:memory - a self-proving harness for the second-brain recall quality.
 *
 * It builds a realistic durable-memory set (a believable person's profile,
 * preferences, facts, and episodes), then runs a battery of recall scenarios
 * through BOTH the raw store search and the production `selectPromptMemories`
 * path - the exact selection a live turn uses to decide what the model sees.
 * Every scenario prints what was actually recalled (so quality is visible, not
 * just asserted) and fails loudly if a proven recall behavior regresses.
 *
 * It also runs a KNOWN-GAPS probe: queries that recall today's product *should*
 * eventually handle (typos, morphology) but does not yet. Those are reported,
 * not failed - so the harness stays honest about the limits while still going
 * green on what genuinely works. When a gap is closed, its line flips to "ok".
 *
 * Deterministic by design: no model, no provider credentials, no device. The
 * semantic word-vector geometry is seeded synthetically here, reproducing what
 * the on-device embedding model supplies live - the same trick the unit tests
 * use. The REAL on-device dictionary is a separate, device-gated proof (it needs
 * the Mac helper); this harness proves the recall ranking that runs without it.
 *
 * Run:  bun run dogfood:memory
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { selectPromptMemories } from "../../src/memory/recall";
import { openMemoryStore } from "../../src/memory/store";
import type { MemoryInput, MemoryRecord, MemoryStore } from "../../src/memory/types";

// --------------------------------------------------------------------------
// A believable second brain. Phrased as durable statements about the user, the
// way the capture pipeline stores them. Stable timestamps keep the recency
// scenario deterministic; the rest default to "now" inside the store.
// --------------------------------------------------------------------------

const SECOND_BRAIN: readonly MemoryInput[] = [
  { kind: "profile", text: "Your name is Gabriel.", source: "user" },
  { kind: "profile", text: "You are a software engineer building a personal AI agent.", source: "user" },
  { kind: "preference", text: "You take your coffee black, no sugar.", source: "user" },
  { kind: "preference", text: "You prefer immutable data patterns and many small files.", source: "user" },
  { kind: "preference", text: "You want the honest tradeoffs, not just the happy path.", source: "user" },
  { kind: "fact", text: "Your passport expires in March; renew it before the Italy trip.", source: "s-trip" },
  { kind: "fact", text: "Your sister Maya's birthday is October 12.", source: "s-family" },
  { kind: "fact", text: "You parked the rental car on the airport's blue level, row 14.", source: "s-airport" },
  { kind: "fact", text: "Your dentist appointment is on the 20th at 9am.", source: "s-cal" },
  { kind: "fact", text: "The wifi password at the cabin is northwind-42.", source: "s-cabin" },
  { kind: "fact", text: "You are allergic to penicillin.", source: "s-health" },
  { kind: "fact", text: "Your accountant is Dana Reyes at Reyes and Co.", source: "s-money" },
  { kind: "episode", text: "Last week you fixed the coffee-black memory recall leak.", source: "s-101" },
  { kind: "episode", text: "You decided to keep Bun after the daemon soak showed no leak.", source: "s-102" },
  { kind: "episode", text: "You met Priya at the conference and promised to send her the P2P write-up.", source: "s-103" },
];

// Two near-tie memories on the same topic with controlled timestamps, so the
// recency scenario can prove a fresh correction outranks the stale fact.
const STALE_LATTE: MemoryInput = {
  kind: "preference",
  text: "Gabriel takes whole milk in his latte.",
  source: "s-old",
  createdAt: "2025-09-01T00:00:00.000Z",
};
const FRESH_LATTE: MemoryInput = {
  kind: "preference",
  text: "Gabriel switched to oat milk in his latte.",
  source: "s-new",
  createdAt: "2026-06-01T00:00:00.000Z",
};

// Synthetic word-vector geometry: coffee / espresso / caffeine point the same
// way; unrelated words point elsewhere. Unit-normalized, exactly the shape the
// on-device model returns. This is what lets "espresso" recall "coffee black"
// with zero shared tokens.
function unit(x: number, y: number, z: number): Float32Array {
  const m = Math.sqrt(x * x + y * y + z * z);
  return new Float32Array([x / m, y / m, z / m]);
}

const WORD_VECTORS = new Map<string, Float32Array>([
  ["coffee", unit(1, 0.1, 0)],
  ["espresso", unit(0.96, 0.12, 0)],
  ["caffeine", unit(0.93, 0.15, 0.02)],
  ["black", unit(0, 0, 1)],
  ["weather", unit(0, 1, 0.1)],
  ["sunny", unit(0.05, 0.97, 0.1)],
]);

// --------------------------------------------------------------------------
// Reporting: collect every check, print what was recalled, and fail at the end
// if any PROVEN scenario regressed. Known gaps are reported separately and do
// not fail the run.
// --------------------------------------------------------------------------

interface Check {
  readonly scenario: string;
  readonly proves: string;
  readonly query: string;
  readonly expected: string;
  readonly recalled: readonly string[];
  readonly ok: boolean;
}

interface Gap {
  readonly query: string;
  readonly want: string;
  readonly found: boolean;
  readonly why: string;
}

const checks: Check[] = [];
const gaps: Gap[] = [];

function hitLine(record: MemoryRecord): string {
  return `[${record.kind}] ${record.text}`;
}

function record(
  scenario: string,
  proves: string,
  query: string,
  expected: string,
  hits: readonly MemoryRecord[],
  ok: boolean,
): void {
  checks.push({ scenario, proves, query, expected, recalled: hits.map(hitLine), ok });
}

function top(hits: readonly MemoryRecord[]): MemoryRecord | undefined {
  return hits[0];
}

function topIncludes(hits: readonly MemoryRecord[], needle: string): boolean {
  return top(hits)?.text.toLowerCase().includes(needle.toLowerCase()) ?? false;
}

function noneInclude(hits: readonly MemoryRecord[], needle: string): boolean {
  return !hits.some((h) => h.text.toLowerCase().includes(needle.toLowerCase()));
}

// --------------------------------------------------------------------------
// Proven scenarios - each exercises one recall mechanism a real second brain
// depends on, and each is expected to pass.
// --------------------------------------------------------------------------

function runScenarios(store: MemoryStore): void {
  // 1. Lexical recall (FTS5/BM25): a direct keyword finds the exact fact.
  {
    const q = "when does my passport expire";
    const hits = store.search(q, 4);
    record("lexical", "FTS5 keyword recall", q, "top hit mentions the passport", hits, topIncludes(hits, "passport"));
  }

  // 2. Semantic-only recall: zero shared tokens; only the espresso~coffee word
  //    pair can surface the coffee preference.
  {
    const q = "espresso";
    const hits = store.search(q, 3, { queryWordVectors: store.wordVectorsFor(["espresso"]) });
    record("semantic", "word-vector recall (no lexical overlap)", q, "top hit is the coffee preference", hits, topIncludes(hits, "coffee"));
  }

  // 3. Multi-token disambiguation: a natural "where did I..." question picks the
  //    one right fact out of fifteen. The everyday second-brain ask.
  {
    const q = "where did I leave the rental car";
    const hits = store.search(q, 3);
    record("disambiguation", "multi-token relevance picks the right fact", q, "top hit is the parking spot", hits, topIncludes(hits, "blue level"));
  }

  // 4. Recency wins: a fresh correction outranks a stale near-tie on the same topic.
  {
    const q = "milk in my latte";
    const hits = store.search(q, 3);
    record("recency", "fresh correction outranks stale fact", q, "top hit is the oat-milk correction", hits, topIncludes(hits, "oat milk"));
  }

  // 5. Noise floor / precision: an unrelated query must not surface private facts.
  {
    const q = "photosynthesis chlorophyll reaction";
    const hits = store.search(q, 4);
    const clean = noneInclude(hits, "passport") && noneInclude(hits, "penicillin") && noneInclude(hits, "accountant");
    record("precision", "unrelated query leaks no private facts", q, "no passport / penicillin / accountant in results", hits, clean);
  }

  // 6. Production path - minimal-core gating: a plain greeting carries only the always-on
  //    core (stable identity), while a non-core profile fact (the coffee preference) rides in
  //    ONLY when the message makes it salient - never on "hello". This is the fix for the
  //    "it mentions I take my coffee black when I just say hello" complaint.
  {
    const greeting = selectPromptMemories(store, "hello");
    const coreHasName = greeting.profile.some((r) => r.text.includes("Gabriel"));
    const coreIsIdentityOnly = greeting.profile.every((r) => r.kind === "profile");
    const greetingLeaksNoCoffee = noneInclude(greeting.visible, "coffee");

    const drink = selectPromptMemories(store, "what do I usually like to drink, my coffee order");
    const coffeeSalientNow = drink.recalled.some((r) => r.text.toLowerCase().includes("coffee"));

    record(
      "profile-minimal-core",
      "greeting carries only the always-on core; preferences surface only when salient",
      "hello  ->  what do I usually like to drink",
      "name always present, no coffee on hello, coffee recalled when the message is about it",
      greeting.visible,
      coreHasName && coreIsIdentityOnly && greetingLeaksNoCoffee && coffeeSalientNow,
    );
  }

  // 7. Production path - recall merge: a relevant fact is added as origin "recall"
  //    on top of the always-on profile, exactly as a live turn would see it.
  {
    const q = "remind me to renew my passport before the trip";
    const sel = selectPromptMemories(store, q);
    const recalledPassport = sel.recalled.some((r) => r.text.toLowerCase().includes("passport"));
    const visibleHasProfile = sel.visible.some((r) => r.origin === "profile");
    record("recall-merge", "production path merges profile + message-relevant recall", q, "passport fact recalled alongside the profile", sel.visible, recalledPassport && visibleHasProfile);
  }
}

// --------------------------------------------------------------------------
// Known gaps - real queries a daily second brain will see that current recall
// misses. FTS is exact-token and the local-vector floor drops many single-char
// typos and morphology (allergy vs allergic). Reported, not failed; a B3 fuzzy/
// stemming pass should flip these to "ok".
// --------------------------------------------------------------------------

function runGapProbes(store: MemoryStore): void {
  const probes: ReadonlyArray<{ query: string; want: string; why: string }> = [
    { query: "pennicillin", want: "penicillin", why: "single-char typo (extra n)" },
    { query: "penicilin", want: "penicillin", why: "single-char typo (missing l)" },
    { query: "allergy", want: "penicillin", why: "morphology: stored as 'allergic', no stemming" },
    { query: "dentist apointment", want: "dentist", why: "typo in a real word ('apointment')" },
  ];
  for (const p of probes) {
    const hits = store.search(p.query, 4);
    gaps.push({ query: p.query, want: p.want, found: hits.some((h) => h.text.toLowerCase().includes(p.want)), why: p.why });
  }
}

// --------------------------------------------------------------------------

function printReport(): boolean {
  let allOk = true;
  for (const c of checks) {
    const status = c.ok ? "PASS" : "FAIL";
    if (!c.ok) allOk = false;
    console.log(`\n[${status}] ${c.scenario} - ${c.proves}`);
    console.log(`  query:    "${c.query}"`);
    console.log(`  expected: ${c.expected}`);
    console.log("  recalled:");
    if (c.recalled.length === 0) {
      console.log("    (nothing)");
    } else {
      for (const line of c.recalled.slice(0, 6)) console.log(`    - ${line}`);
    }
  }

  console.log("\n--- KNOWN GAPS (reported, not failed - targets for B3) ---");
  for (const g of gaps) {
    const tag = g.found ? "ok  " : "GAP ";
    console.log(`  [${tag}] "${g.query}" -> ${g.found ? `recalls '${g.want}'` : `misses '${g.want}'`}  (${g.why})`);
  }
  return allOk;
}

async function main(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "wotann-memory-dogfood-"));
  const store = openMemoryStore(join(dir, "memory.db"));
  try {
    for (const input of SECOND_BRAIN) store.remember(input);
    store.remember(STALE_LATTE);
    store.remember(FRESH_LATTE);
    store.storeWordVectors(WORD_VECTORS);

    runScenarios(store);
    runGapProbes(store);
    const allOk = printReport();

    const passed = checks.filter((c) => c.ok).length;
    const openGaps = gaps.filter((g) => !g.found).length;
    console.log("\n" + JSON.stringify({
      ok: allOk,
      scenarios: checks.length,
      passed,
      failed: checks.length - passed,
      knownGaps: openGaps,
      memories: store.overview().total,
      note: "Synthetic word-vectors stand in for the on-device dictionary; the real device embeddings are a separate device-kit proof.",
    }, null, 2));

    if (!allOk) {
      throw new Error(`${checks.length - passed} of ${checks.length} proven recall scenarios regressed.`);
    }
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
