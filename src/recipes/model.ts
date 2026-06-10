import { randomUUID } from "node:crypto";

import { describeAction, isConsequential } from "../sessions/activity";
import { eventText } from "../sessions/payload";
import type { SessionEvent } from "../sessions/types";
import type { Recipe, RecipeShare } from "./types";

const MAX_STEP = 220;
const MAX_SCHEDULED_PROMPT = 3900;
const MAX_RECIPE_RUNS = 20;

function rec(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function oneLine(text: string, max = MAX_STEP): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max)}...` : collapsed;
}

function titleFrom(events: readonly SessionEvent[]): string {
  for (const event of events) {
    if (event.kind !== "user_message") continue;
    const text = eventText(event.data);
    if (text !== null && text.trim().length > 0) return oneLine(text, 60);
  }
  return "Untitled recipe";
}

export function recipeById(recipes: readonly Recipe[], id: string): Recipe | undefined {
  return recipes.find((r) => r.id === id);
}

export function recipeFromSession(
  sourceSessionId: string,
  events: readonly SessionEvent[],
  input: { readonly name?: string; readonly description?: string; readonly id?: string; readonly now: string },
): Recipe {
  const name = oneLine(input.name?.trim() || titleFrom(events), 80);
  const steps: string[] = [];
  for (const event of events) {
    const data = rec(event.data);
    if (event.kind === "user_message") {
      const text = eventText(event.data);
      if (text !== null) steps.push(`User asked: ${oneLine(text)}`);
    } else if (event.kind === "tool_call") {
      const tool = String(data["name"] ?? "");
      if (isConsequential(tool)) steps.push(`Agent action: ${oneLine(describeAction(tool, rec(data["arguments"])))}`);
    } else if (event.kind === "assistant_message") {
      const text = eventText(event.data);
      if (text !== null && steps.length < 12) steps.push(`Agent replied: ${oneLine(text)}`);
    }
  }
  const demonstrated = steps.length > 0 ? steps : ["No usable steps were found in the source session."];
  const prompt =
    `Repeat this saved recipe for the user: ${name}.\n\n` +
    `Use the current situation and the user's live data; do not assume old facts are still true. ` +
    `Follow the demonstrated shape below, but verify with tools as needed. Every real-world write, ` +
    `browser action, desktop action, shell command, or native-app action still goes through the normal ` +
    `consent gate.\n\nDemonstrated steps:\n${demonstrated.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;

  return {
    id: input.id ?? `rcp_${randomUUID()}`,
    name,
    description: input.description?.trim() ?? "",
    status: "active",
    sourceSessionId,
    prompt,
    steps: demonstrated,
    createdAt: input.now,
    updatedAt: input.now,
    runCount: 0,
    lastRunAt: null,
    runs: [],
    preapprovedAt: null,
  };
}

export function markRecipeRun(recipes: readonly Recipe[], id: string, now: string, sessionId: string): Recipe[] {
  return recipes.map((recipe) =>
    recipe.id === id
      ? {
          ...recipe,
          runCount: recipe.runCount + 1,
          lastRunAt: now,
          runs: [{ sessionId, ranAt: now }, ...recipe.runs].slice(0, MAX_RECIPE_RUNS),
          updatedAt: now,
        }
      : recipe,
  );
}

export function exportRecipe(recipe: Recipe): RecipeShare {
  return {
    type: "wotann.recipe",
    version: 1,
    name: recipe.name,
    description: recipe.description,
    prompt: recipe.prompt,
    steps: [...recipe.steps],
  };
}

export function recipeFromShare(
  share: RecipeShare,
  input: { readonly id?: string; readonly now: string },
): Recipe {
  return {
    id: input.id ?? `rcp_${randomUUID()}`,
    name: oneLine(share.name, 80),
    description: share.description.trim(),
    status: "active",
    sourceSessionId: "",
    prompt: share.prompt,
    steps: [...share.steps],
    createdAt: input.now,
    updatedAt: input.now,
    runCount: 0,
    lastRunAt: null,
    runs: [],
    preapprovedAt: null,
  };
}

export function scheduledRecipePrompt(recipe: Recipe): string {
  // The recipe prompt already names itself ("Repeat this saved recipe... NAME"); this wrapper only
  // adds the scheduling context, so the model never sees the name announced twice.
  const prompt = `This is a scheduled run of the saved recipe below; execute it now.\n\n${recipe.prompt}`;
  if (prompt.length <= MAX_SCHEDULED_PROMPT) return prompt;
  return `${prompt.slice(0, MAX_SCHEDULED_PROMPT - 32).trimEnd()}\n...[recipe prompt truncated]`;
}

export function setRecipePreapproval(recipes: readonly Recipe[], id: string, enabled: boolean, now: string): Recipe[] {
  return recipes.map((recipe) =>
    recipe.id === id
      ? { ...recipe, preapprovedAt: enabled ? recipe.preapprovedAt ?? now : null, updatedAt: now }
      : recipe,
  );
}
