import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { Message } from "../core/types";
import { memoryPrivacyAllowsWrite } from "../memory/privacy";
import { appendPersonaValues } from "../persona";
import { mutateRecipes } from "../recipes/store";
import type { Recipe } from "../recipes/types";
import type { RuntimeServices } from "../runtime/services";
import { recentActivity } from "../sessions/feed";
import { listSessionSummaries } from "../sessions/summary";
import { appendEvent } from "../sessions/store";
import { readAutonomyState, writeAutonomyState } from "./store";
import type { SelfImprovementRecord } from "./store";

export interface SelfImprovementInput {
  readonly services: RuntimeServices;
  readonly statePath: string;
  readonly now: Date;
  readonly nightBudget: number;
}

const suggestionSchema = z.object({
  memories: z.array(z.object({
    kind: z.enum(["fact", "preference"]),
    text: z.string().min(1).max(260),
  }).strict()).max(5).default([]),
  personaValues: z.array(z.string().min(1).max(220)).max(3).default([]),
  recipeDrafts: z.array(z.object({
    name: z.string().min(1).max(80),
    description: z.string().max(500).default(""),
    prompt: z.string().min(1).max(2000),
    steps: z.array(z.string().min(1).max(220)).max(12).default([]),
  }).strict()).max(3).default([]),
}).strict();

type ImprovementSuggestion = z.infer<typeof suggestionSchema>;

function oneLine(text: string, max = 260): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max)}...` : collapsed;
}

function dayStamp(now: Date): string {
  return now.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function title(now: Date): string {
  return `Self Improvement - ${dayStamp(now)}`;
}

async function memoryWritesAllowed(services: RuntimeServices): Promise<boolean> {
  const privacy = services.memoryPrivacy ? await services.memoryPrivacy() : undefined;
  return privacy === undefined || memoryPrivacyAllowsWrite(privacy);
}

function parseSuggestion(content: string): ImprovementSuggestion {
  const trimmed = content.trim();
  if (trimmed.length === 0) return { memories: [], personaValues: [], recipeDrafts: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { memories: [], personaValues: [], recipeDrafts: [] };
  }
  const result = suggestionSchema.safeParse(parsed);
  return result.success ? result.data : { memories: [], personaValues: [], recipeDrafts: [] };
}

async function selfImprovementMessages(
  services: RuntimeServices,
  now: Date,
  limit: number,
): Promise<readonly Message[]> {
  const [activity, sessions] = await Promise.all([
    recentActivity(services.sessionsDir, limit),
    listSessionSummaries(services.sessionsDir),
  ]);
  const memories = services.memory?.all(Math.min(limit, 30)) ?? [];
  const activityLines = activity.map((entry) => `- ${entry.text} (${entry.title || entry.sessionId})`).join("\n") ||
    "No recent activity.";
  const sessionLines = sessions.slice(0, Math.max(6, Math.min(limit, 24))).map(
    (session) => `- ${session.title}: ${session.preview || "no reply yet"}`,
  ).join("\n") || "No recent conversations.";
  const memoryLines = memories.map((memory) => `- ${memory.kind}: ${memory.text}`).join("\n") ||
    "No durable memories.";
  const prompt =
    `Today is ${dayStamp(now)}. Inspect the local activity, sessions, and memories below.\n\n` +
    `Return JSON only, matching this exact shape:\n` +
    `{"memories":[{"kind":"fact","text":"..."}],"personaValues":["..."],"recipeDrafts":[{"name":"...","description":"...","prompt":"...","steps":["..."]}]}\n\n` +
    `Rules: do not propose code changes, tool changes, credentials, or external actions. ` +
    `Only suggest durable facts/preferences clearly supported by the evidence. Persona values must be ` +
    `general behavior rules for the assistant. Recipe drafts must be safe prompts for future user review; ` +
    `do not mark them as already run.\n\nRecent activity:\n${activityLines}\n\nRecent conversations:\n${sessionLines}\n\nMemories:\n${memoryLines}`;
  return [
    {
      role: "system",
      content:
        "You improve a private local personal agent from its own records. " +
        "You have no tools, cannot change code, and must return only bounded JSON.",
    },
    { role: "user", content: prompt },
  ];
}

async function writeRecipeDrafts(
  services: RuntimeServices,
  sessionId: string,
  now: string,
  drafts: ImprovementSuggestion["recipeDrafts"],
): Promise<readonly string[]> {
  if (services.recipesPath === undefined || drafts.length === 0) return [];
  const recipes: Recipe[] = drafts.map((draft) => ({
    id: `rcp_${randomUUID()}`,
    name: oneLine(draft.name, 80),
    description: draft.description.trim(),
    status: "draft",
    sourceSessionId: sessionId,
    prompt:
      `Draft recipe from self-improvement. Review before activating.\n\n` +
      `${draft.prompt.trim()}\n\nNormal consent gates still apply to every real-world action.`,
    steps: draft.steps.length > 0 ? draft.steps.map((step) => oneLine(step)) : [oneLine(draft.prompt)],
    createdAt: now,
    updatedAt: now,
    runCount: 0,
    lastRunAt: null,
    runs: [],
    preapprovedAt: null,
  }));
  await mutateRecipes(services.recipesPath, (current) => [...recipes, ...current]);
  for (const recipe of recipes) {
    await appendEvent(services.sessionsDir, sessionId, {
      kind: "recipe_drafted",
      data: { id: recipe.id, name: recipe.name, status: recipe.status },
    });
  }
  return recipes.map((recipe) => recipe.id);
}

export async function runSelfImprovement(input: SelfImprovementInput): Promise<SelfImprovementRecord> {
  const now = input.now.toISOString();
  const sessionId = `autonomy-improve-${input.now.toISOString().slice(0, 10)}-${randomUUID()}`;
  await appendEvent(input.services.sessionsDir, sessionId, {
    kind: "autonomy_run",
    data: { type: "self_improvement", mode: "local_apply" },
  });
  const response = await input.services.provider.complete({
    messages: await selfImprovementMessages(input.services, input.now, input.nightBudget),
    tools: [],
  });
  await appendEvent(input.services.sessionsDir, sessionId, {
    kind: "model_response",
    data: { content: response.content, toolCalls: [] },
  });
  const suggestion = parseSuggestion(response.content);

  const appliedMemoryIds: string[] = [];
  if (input.services.memory !== undefined && await memoryWritesAllowed(input.services)) {
    for (const memory of suggestion.memories) {
      const saved = input.services.memory.remember({
        kind: memory.kind,
        text: memory.text,
        source: sessionId,
        createdAt: now,
      });
      appliedMemoryIds.push(saved.id);
      await appendEvent(input.services.sessionsDir, sessionId, {
        kind: "memory_captured",
        data: { id: saved.id, kind: saved.kind, text: saved.text },
      });
    }
  }

  let personaPatchBefore = null;
  let personaPatchAfter = null;
  if (input.services.personaPath !== undefined && suggestion.personaValues.length > 0) {
    const patch = await appendPersonaValues(input.services.personaPath, suggestion.personaValues);
    if (patch.added.length > 0) {
      personaPatchBefore = patch.before;
      personaPatchAfter = patch.after;
      await appendEvent(input.services.sessionsDir, sessionId, {
        kind: "persona_updated",
        data: { added: patch.added, before: patch.before, after: patch.after },
      });
    }
  }

  const draftRecipeIds = await writeRecipeDrafts(input.services, sessionId, now, suggestion.recipeDrafts);
  const summary =
    `Applied ${appliedMemoryIds.length} memories, ` +
    `${personaPatchAfter === null ? 0 : 1} persona patch, and ${draftRecipeIds.length} recipe drafts.`;

  let artifactId: string | null = null;
  if (input.services.createArtifact !== undefined) {
    const artifact = await input.services.createArtifact({
      type: "self_improvement_log",
      title: title(input.now),
      content: summary,
      sessionId,
      projectId: null,
    });
    artifactId = artifact?.id ?? null;
  }
  await appendEvent(input.services.sessionsDir, sessionId, {
    kind: "assistant_message",
    data: { text: summary },
  });

  const record: SelfImprovementRecord = {
    id: randomUUID(),
    sessionId,
    title: title(input.now),
    summary,
    appliedMemoryIds,
    personaPatchBefore,
    personaPatchAfter,
    personaPatchRevertedAt: null,
    draftRecipeIds: [...draftRecipeIds],
    artifactId,
    ranAt: now,
  };
  const previous = await readAutonomyState(input.statePath);
  await writeAutonomyState(input.statePath, {
    ...previous,
    lastSelfImprovementRunAt: now,
    latestSelfImprovement: record,
  });
  return record;
}
