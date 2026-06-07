import { test, expect, describe } from "bun:test";

import type { SessionEvent } from "../sessions/types";
import { recipeFromSession, markRecipeRun } from "./model";

const events: SessionEvent[] = [
  { seq: 1, at: "t1", kind: "user_message", data: { text: "Book my usual demo prep" } },
  { seq: 2, at: "t2", kind: "tool_call", data: { id: "a", name: "browse_click", arguments: { role: "button", name: "Export" } } },
  { seq: 3, at: "t3", kind: "assistant_message", data: { text: "Done." } },
];

describe("recipes/model", () => {
  test("recipeFromSession captures demonstrated user asks and consequential actions", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r1" });
    expect(recipe.name).toBe("Book my usual demo prep");
    expect(recipe.steps).toContain("User asked: Book my usual demo prep");
    expect(recipe.steps.some((s) => s.includes('clicked button "Export"'))).toBe(true);
    expect(recipe.prompt).toContain("normal consent gate");
  });

  test("markRecipeRun increments run metadata immutably", () => {
    const recipe = recipeFromSession("s1", events, { now: "now", id: "r1" });
    const updated = markRecipeRun([recipe], "r1", "later");
    expect(updated[0]?.runCount).toBe(1);
    expect(updated[0]?.lastRunAt).toBe("later");
    expect(recipe.runCount).toBe(0);
  });
});
