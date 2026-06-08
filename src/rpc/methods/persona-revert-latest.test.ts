import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeAutonomyState } from "../../autonomy/store";
import { readPersonaPatch, writePersonaPatch } from "../../persona/patch";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc persona revert latest", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;
  let personaPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-persona-revert-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-persona-revert-ws-"));
    autonomyPath = join(dir, "autonomy.json");
    personaPath = join(dir, "persona.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: workspace,
        autonomyPath,
        personaPath,
      },
      turns: createTurnHub(),
    };
  }

  test("reverts the persona patch from the latest self-improvement run once", async () => {
    const before = { soul: { values: ["Prefer concise summaries."] } };
    const after = { soul: { values: ["Prefer concise summaries.", "Be concrete."] } };
    await writePersonaPatch(personaPath, after);
    await writeAutonomyState(autonomyPath, {
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: "2026-06-07T11:00:00.000Z",
      latestSelfImprovement: {
        id: "imp1",
        sessionId: "autonomy-improve-2026-06-07-demo",
        title: "Self Improvement - Jun 7, 2026",
        summary: "Applied one persona patch.",
        appliedMemoryIds: [],
        personaPatchBefore: before,
        personaPatchAfter: after,
        personaPatchRevertedAt: null,
        draftRecipeIds: [],
        artifactId: null,
        ranAt: "2026-06-07T11:00:00.000Z",
      },
      settings: {
        mode: "on",
        hourLocal: 6,
        nightBudget: 20,
        autopilotDailyLimit: 6,
      },
      goals: [],
      goalRuns: [],
    });

    const first = await dispatch({ id: 1, method: "persona.revertLatest", params: {} }, ctx());

    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("unreachable");
    expect((first.result as { reverted: boolean }).reverted).toBe(true);
    expect((first.result as { improvement: { personaPatchRevertedAt: string | null } }).improvement.personaPatchRevertedAt).not.toBeNull();
    expect(await readPersonaPatch(personaPath)).toEqual(before);

    const second = await dispatch({ id: 2, method: "persona.revertLatest", params: {} }, ctx());

    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("unreachable");
    expect((second.result as { reverted: boolean }).reverted).toBe(false);
    expect(await readPersonaPatch(personaPath)).toEqual(before);
  });
});
