import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addArtifact, makeArtifact } from "../artifacts/model";
import { mutateArtifacts, readArtifacts } from "../artifacts/store";
import { openMemoryStore } from "../memory";
import { loadPersona } from "../persona";
import { scriptedProvider } from "../providers/scripted";
import { readRecipes } from "../recipes/store";
import type { RuntimeServices } from "../runtime/services";
import { appendEvent, readEvents } from "../sessions/store";
import { defaultRegistry } from "../tools/index";
import { runSelfImprovement } from "./self-improve";
import { readAutonomyState } from "./store";

describe("self improvement", () => {
  let dir: string;
  let workspace: string;
  let statePath: string;
  let personaPath: string;
  let recipesPath: string;
  let artifactsPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-self-improve-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-self-improve-ws-"));
    statePath = join(dir, "autonomy.json");
    personaPath = join(dir, "persona.json");
    recipesPath = join(dir, "recipes.json");
    artifactsPath = join(dir, "artifacts.json");
    await appendEvent(dir, "work", { kind: "user_message", data: { text: "Every morning, tell me what changed." } });
    await appendEvent(dir, "work", { kind: "assistant_message", data: { text: "I will keep it concrete." } });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  test("applies bounded local improvements and records reversible state", async () => {
    const provider = scriptedProvider([{
      content: JSON.stringify({
        memories: [{ kind: "preference", text: "Gabriel prefers concrete morning briefings." }],
        personaValues: ["Keep morning briefings concrete and evidence-based."],
        recipeDrafts: [{
          name: "Morning review",
          description: "Review yesterday before the user starts work.",
          prompt: "Review recent activity and prepare a concise morning note.",
          steps: ["Read recent activity", "Draft a concise note"],
        }],
      }),
      toolCalls: [],
    }]);
    const memory = openMemoryStore(join(dir, "memory.db"));
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
      memory,
      personaPath,
      recipesPath,
      createArtifact: async (input) => {
        const id = randomUUID();
        await mutateArtifacts(artifactsPath, (list) =>
          addArtifact(list, makeArtifact(input, id, "2026-06-07T11:00:00.000Z"))
        );
        return { id };
      },
    };

    try {
      const record = await runSelfImprovement({
        services,
        statePath,
        now: new Date("2026-06-07T11:00:00.000Z"),
        nightBudget: 12,
      });

      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0]?.tools).toEqual([]);
      expect(provider.calls[0]?.messages[1]?.content).toContain("Every morning");
      expect(record.appliedMemoryIds).toHaveLength(1);
      expect(record.personaPatchBefore).toEqual({});
      expect(record.personaPatchAfter?.soul?.values).toContain("Keep morning briefings concrete and evidence-based.");
      expect(record.draftRecipeIds).toHaveLength(1);
      expect(record.artifactId).not.toBeNull();
      expect(loadPersona(personaPath).soul.values).toContain("Keep morning briefings concrete and evidence-based.");
      expect(memory.all()[0]?.text).toBe("Gabriel prefers concrete morning briefings.");

      const recipes = await readRecipes(recipesPath);
      expect(recipes).toHaveLength(1);
      expect(recipes[0]?.status).toBe("draft");
      expect(recipes[0]?.name).toBe("Morning review");

      const artifacts = await readArtifacts(artifactsPath);
      expect(artifacts[0]?.type).toBe("self_improvement_log");

      const state = await readAutonomyState(statePath);
      expect(state.lastSelfImprovementRunAt).toBe("2026-06-07T11:00:00.000Z");
      expect(state.latestSelfImprovement?.id).toBe(record.id);

      const events = await readEvents(dir, record.sessionId);
      expect(events.map((event) => event.kind)).toEqual([
        "autonomy_run",
        "model_response",
        "memory_captured",
        "persona_updated",
        "recipe_drafted",
        "assistant_message",
      ]);
    } finally {
      memory.close();
    }
  });

  test("skips memory writes when memory learning is off but still applies reversible local changes", async () => {
    const provider = scriptedProvider([{
      content: JSON.stringify({
        memories: [{ kind: "preference", text: "Gabriel prefers concrete morning briefings." }],
        personaValues: ["Keep morning briefings concrete and evidence-based."],
        recipeDrafts: [],
      }),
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
      personaPath,
      recipesPath,
    };

    try {
      const record = await runSelfImprovement({
        services,
        statePath,
        now: new Date("2026-06-07T11:00:00.000Z"),
        nightBudget: 12,
      });

      expect(record.appliedMemoryIds).toEqual([]);
      expect(memory.all()).toEqual([]);
      expect(record.personaPatchAfter?.soul?.values).toContain("Keep morning briefings concrete and evidence-based.");
      const events = await readEvents(dir, record.sessionId);
      expect(events.map((event) => event.kind)).toEqual([
        "autonomy_run",
        "model_response",
        "persona_updated",
        "assistant_message",
      ]);
    } finally {
      memory.close();
    }
  });
});
