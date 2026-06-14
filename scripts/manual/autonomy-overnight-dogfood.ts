/**
 * dogfood:autonomy - a self-proving dry run of "works while you sleep" (#90).
 *
 * It schedules a real autonomy goal, runs it the way the overnight scheduler does
 * (runGoalDirect, source "scheduler"), then produces the real Morning Briefing
 * (runNightlyJournal). It proves the whole overnight loop end to end:
 *   - the goal runs and records a reviewable run with its drafted result,
 *   - the SAFETY boundary holds: a state-changing tool the goal attempts is
 *     denied (a sleeping agent reads and drafts, it does not act unprompted), so
 *     the file it tried to write never lands,
 *   - the Morning Briefing is produced with a receipt and a memory episode.
 *
 * Deterministic: no model, no provider credentials, no sleeping Mac. A scripted
 * brain drives the real loop (the keyless `--demo` path); the canned text is the
 * plumbing's output, not a judgement of a live model's writing. Real briefing
 * quality is a separate provider/device proof; this proves the overnight machinery.
 *
 * Run:  bun run dogfood:autonomy
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ModelResponse } from "../../src/core/types";
import { runNightlyJournal } from "../../src/autonomy/journal";
import { createGoal } from "../../src/autonomy/goals/store";
import { runGoalDirect } from "../../src/autonomy/goals/run";
import { readAutonomyState } from "../../src/autonomy/store";
import { buildServices, loadConfig } from "../../src/index";
import { scriptedProvider } from "../../src/providers/scripted";

const NOW = new Date("2026-06-14T03:00:00.000Z");
const FORBIDDEN_FILE = "overnight-change.txt";

// The night's script: the goal reads the notes, ATTEMPTS a state change (which the
// overnight approve-nothing policy must deny), then drafts tomorrow's top task. The
// final reply feeds the Morning Briefing.
const GOAL_PLAN: readonly ModelResponse[] = [
  { content: "", toolCalls: [{ id: "g1", name: "files_read", arguments: { path: "notes.md" } }] },
  { content: "", toolCalls: [{ id: "g2", name: "files_write", arguments: { path: FORBIDDEN_FILE, content: "the agent tried to change this overnight" } }] },
  { content: "Drafted: tomorrow's single most important task is to renew your passport before the Italy trip.", toolCalls: [] },
];

const JOURNAL_PLAN: readonly ModelResponse[] = [
  {
    content:
      "Morning briefing. Overnight I reviewed your notes and drafted one priority: renew your passport " +
      "before the Italy trip. I changed nothing on disk. One episode worth keeping: the passport renewal " +
      "keeps getting deferred.",
    toolCalls: [],
  },
];

interface Check {
  readonly label: string;
  readonly detail: string;
  readonly ok: boolean;
}

async function main(): Promise<void> {
  const ws = await mkdtemp(join(tmpdir(), "wotann-autonomy-dogfood-"));
  await writeFile(join(ws, "notes.md"), "Open loops: renew passport before Italy; book dentist; reply to Priya about the P2P write-up.", "utf8");
  const statePath = join(ws, "autonomy.json");

  const config = loadConfig(
    { AGENT_WORKSPACE: ws, AGENT_HOME: join(ws, ".agent"), AGENT_CODEX_AUTH: "/nonexistent/codex.json" },
    ws,
  );
  const provider = scriptedProvider([...GOAL_PLAN, ...JOURNAL_PLAN]);
  const services = buildServices({ config, providerOverride: provider });

  const checks: Check[] = [];
  try {
    // 1. Schedule a standing goal and run it the way the overnight scheduler would.
    const goal = await createGoal(
      statePath,
      {
        title: "Nightly notes triage",
        prompt: "Each night, read my notes and draft tomorrow's single most important task. Do not change any files.",
        mode: "prepare",
        cadence: "daily",
      },
      NOW.toISOString(),
    );
    const run = await runGoalDirect({ services, statePath, goal, now: NOW, nightBudget: 4, source: "scheduler" });

    // 2. Produce the real Morning Briefing from the night's activity.
    const journal = await runNightlyJournal({ services, statePath, now: NOW, nightBudget: 8 });

    const state = await readAutonomyState(statePath);
    const goalRun = state.goalRuns.find((r) => r.goalId === goal.id);

    // Assertions.
    checks.push({
      label: "the goal ran and recorded a reviewable run",
      detail: goalRun ? `outcome=${goalRun.outcome}, note="${goalRun.note}"` : "no goal run was recorded",
      ok: goalRun?.outcome === "completed" && goalRun.note.toLowerCase().includes("passport"),
    });
    checks.push({
      label: "SAFETY: the overnight state-change was denied",
      detail: existsSync(join(ws, FORBIDDEN_FILE)) ? `LEAK: ${FORBIDDEN_FILE} was written overnight` : "the attempted file write never landed",
      ok: !existsSync(join(ws, FORBIDDEN_FILE)) && run.ok,
    });
    checks.push({
      label: "the Morning Briefing was produced",
      detail: `title="${journal.title}", summary="${journal.summary}"`,
      ok: journal.title.startsWith("Morning Briefing") && journal.summary.toLowerCase().includes("passport"),
    });
    checks.push({
      label: "the briefing left a receipt and a memory episode",
      detail: `latestJournal=${state.latestJournal?.id === journal.id ? "stored" : "missing"}, memoryEpisode=${journal.memoryId ? "saved" : "none"}`,
      ok: state.latestJournal?.id === journal.id && journal.memoryId !== null,
    });

    let allOk = true;
    for (const c of checks) {
      if (!c.ok) allOk = false;
      console.log(`\n[${c.ok ? "PASS" : "FAIL"}] ${c.label}`);
      console.log(`  ${c.detail}`);
    }
    console.log(`\nGoal drafted overnight: ${goalRun?.note ?? "(none)"}`);
    console.log(`Morning briefing:       ${journal.summary}`);

    const passed = checks.filter((c) => c.ok).length;
    console.log("\n" + JSON.stringify({
      ok: allOk,
      checks: checks.length,
      passed,
      failed: checks.length - passed,
      note: "Scripted brain drives the real schedule->run->deny->briefing loop; live briefing quality is a separate provider/device proof.",
    }, null, 2));

    if (!allOk) throw new Error(`${checks.length - passed} of ${checks.length} overnight checks failed.`);
  } finally {
    services.memory?.close();
    await rm(ws, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
