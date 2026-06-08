import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addArtifact, makeArtifact } from "../artifacts/model";
import { mutateArtifacts, readArtifacts } from "../artifacts/store";
import { openMemoryStore } from "../memory";
import { scriptedProvider } from "../providers/scripted";
import type { RuntimeServices } from "../runtime/services";
import { appendEvent, readEvents } from "../sessions/store";
import { defaultRegistry } from "../tools/index";
import { runNightlyJournal } from "./journal";
import { readAutonomyState } from "./store";

describe("nightly journal", () => {
  let dir: string;
  let workspace: string;
  let statePath: string;
  let artifactsPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-journal-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-journal-ws-"));
    statePath = join(dir, "autonomy.json");
    artifactsPath = join(dir, "artifacts.json");
    await appendEvent(dir, "work", { kind: "user_message", data: { text: "Draft the weekend budget" } });
    await appendEvent(dir, "work", {
      kind: "tool_call",
      data: { id: "tool-1", name: "files_write", arguments: { path: "budget.md" } },
    });
    await appendEvent(dir, "work", { kind: "assistant_message", data: { text: "Budget drafted." } });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  test("builds a prepare-only briefing with no tools, memory, artifact, and state", async () => {
    const provider = scriptedProvider([{
      content: "What happened: the weekend budget was drafted.\nNeeds attention: review it.\nEpisode: budget draft.",
      toolCalls: [],
    }]);
    const memory = openMemoryStore(join(dir, "memory.db"));
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
      memory,
      createArtifact: async (input) => {
        const id = randomUUID();
        await mutateArtifacts(artifactsPath, (list) =>
          addArtifact(list, makeArtifact(input, id, "2026-06-07T10:00:00.000Z"))
        );
        return { id };
      },
    };

    try {
      const record = await runNightlyJournal({
        services,
        statePath,
        now: new Date("2026-06-07T10:00:00.000Z"),
        nightBudget: 12,
      });

      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0]?.tools).toEqual([]);
      expect(provider.calls[0]?.messages[0]?.content).toContain("no tools");
      expect(provider.calls[0]?.messages[1]?.content).toContain("Draft the weekend budget");
      expect(record.memoryId).not.toBeNull();
      expect(record.artifactId).not.toBeNull();
      expect(record.summary).toContain("weekend budget");

      const remembered = memory.all();
      expect(remembered[0]?.text).toContain("Morning briefing");

      const artifacts = await readArtifacts(artifactsPath);
      expect(artifacts).toHaveLength(1);
      expect(artifacts[0]?.type).toBe("morning_briefing");
      expect(artifacts[0]?.title).toContain("Morning Briefing");
      expect(artifacts[0]?.content).toContain("weekend budget");

      const state = await readAutonomyState(statePath);
      expect(state.lastJournalRunAt).toBe("2026-06-07T10:00:00.000Z");
      expect(state.latestJournal?.id).toBe(record.id);

      const events = await readEvents(dir, record.sessionId);
      expect(events.map((event) => event.kind)).toEqual([
        "autonomy_run",
        "model_response",
        "assistant_message",
        "memory_captured",
      ]);
    } finally {
      memory.close();
    }
  });

  test("does not write a journal memory when memory learning is off", async () => {
    const provider = scriptedProvider([{
      content: "What happened: the weekend budget was drafted.\nNeeds attention: review it.",
      toolCalls: [],
    }]);
    const memory = openMemoryStore(join(dir, "memory-off.db"));
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
      memory,
      memoryPrivacy: () => ({ storage: "local_plaintext", sync: "off", learning: "off", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] }),
    };

    try {
      const record = await runNightlyJournal({
        services,
        statePath,
        now: new Date("2026-06-07T10:00:00.000Z"),
        nightBudget: 12,
      });

      expect(record.memoryId).toBeNull();
      expect(memory.all()).toEqual([]);
      const events = await readEvents(dir, record.sessionId);
      expect(events.map((event) => event.kind)).toEqual([
        "autonomy_run",
        "model_response",
        "assistant_message",
      ]);
    } finally {
      memory.close();
    }
  });
});
