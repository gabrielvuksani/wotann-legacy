import { test, expect, describe } from "bun:test";

import type { SessionEvent } from "../sessions/types";
import { recipeFromSession, markRecipeRun, exportRecipe, recipeFromShare, setRecipePreapproval, scheduledRecipePrompt } from "./model";

const events: SessionEvent[] = [
  { seq: 1, at: "t1", kind: "user_message", data: { text: "Book my usual demo prep" } },
  { seq: 2, at: "t2", kind: "tool_call", data: { id: "a", name: "browse_click", arguments: { role: "button", name: "Export" } } },
  { seq: 3, at: "t3", kind: "assistant_message", data: { text: "Done." } },
];

describe("recipes/model", () => {
  test("the consent-gate clause survives into scheduled prompts and the name appears once", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r9" });
    expect(recipe.prompt).toContain("normal consent gate");
    const scheduled = scheduledRecipePrompt(recipe);
    expect(scheduled).toContain("normal consent gate");
    const inPrompt = recipe.prompt.split(recipe.name).length - 1;
    const inScheduled = scheduled.split(recipe.name).length - 1;
    expect(inScheduled).toBe(inPrompt); // the scheduling wrapper never re-announces the name
  });

  test("recipeFromSession captures demonstrated user asks and consequential actions", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r1" });
    expect(recipe.name).toBe("Book my usual demo prep");
    expect(recipe.steps).toContain("User asked: Book my usual demo prep");
    expect(recipe.steps.some((s) => s.includes('clicked button "Export"'))).toBe(true);
    expect(recipe.prompt).toContain("normal consent gate");
    expect(recipe.preapprovedAt).toBe(null);
  });

  test("markRecipeRun increments run metadata immutably", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r1" });
    const updated = markRecipeRun([recipe], "r1", "later", "run1");
    expect(updated[0]?.runCount).toBe(1);
    expect(updated[0]?.lastRunAt).toBe("later");
    expect(updated[0]?.runs).toEqual([{ sessionId: "run1", ranAt: "later" }]);
    expect(recipe.runCount).toBe(0);
    expect(recipe.runs).toEqual([]);
  });

  test("markRecipeRun keeps recent run sessions newest first", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r1" });
    let updated = [recipe];
    for (let i = 0; i < 25; i += 1) {
      updated = markRecipeRun(updated, "r1", `later-${i}`, `run-${i}`);
    }
    expect(updated[0]?.runCount).toBe(25);
    expect(updated[0]?.runs).toHaveLength(20);
    expect(updated[0]?.runs[0]).toEqual({ sessionId: "run-24", ranAt: "later-24" });
    expect(updated[0]?.runs.at(-1)).toEqual({ sessionId: "run-5", ranAt: "later-5" });
  });

  test("preapproval toggles explicitly and immutably", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r1" });
    const approved = setRecipePreapproval([recipe], "r1", true, "later");
    expect(approved[0]?.preapprovedAt).toBe("later");
    expect(approved[0]?.updatedAt).toBe("later");
    expect(recipe.preapprovedAt).toBe(null);

    const cleared = setRecipePreapproval(approved, "r1", false, "final");
    expect(cleared[0]?.preapprovedAt).toBe(null);
    expect(cleared[0]?.updatedAt).toBe("final");
  });

  test("sharing and importing never carry local preapproval", () => {
    const recipe = setRecipePreapproval([recipeFromSession("s1", events, { now: "now", id: "r1" })], "r1", true, "later")[0]!;
    const shared = exportRecipe(recipe);
    expect(shared).not.toHaveProperty("preapprovedAt");

    const imported = recipeFromShare(shared, { id: "r2", now: "imported" });
    expect(imported.preapprovedAt).toBe(null);
  });
});
