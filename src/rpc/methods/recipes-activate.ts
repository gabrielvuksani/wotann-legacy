import { z } from "zod";
import type { Recipe } from "../../recipes/types";
import { mutateRecipes } from "../../recipes/store";
import type { Json } from "../../shared/json";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

function summary(recipe: Recipe): Json {
  return {
    id: recipe.id,
    name: recipe.name,
    description: recipe.description,
    status: recipe.status,
    sourceSessionId: recipe.sourceSessionId,
    stepCount: recipe.steps.length,
    stepsPreview: recipe.steps.slice(0, 4),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
    runCount: recipe.runCount,
    lastRunAt: recipe.lastRunAt,
    preapprovedAt: recipe.preapprovedAt,
  };
}

/** Promote a self-improvement draft recipe to active so the user can run it. */
export const method = defineMethod({
  name: "recipes.activate",
  params: z.object({ id: z.string().min(1) }),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const now = new Date().toISOString();
    let changed = false;
    let selected: Recipe | null = null;
    await mutateRecipes(path, (recipes) => recipes.map((recipe) => {
      if (recipe.id !== params.id) return recipe;
      if (recipe.status === "active") {
        selected = recipe;
        return recipe;
      }
      const next: Recipe = { ...recipe, status: "active", updatedAt: now };
      changed = true;
      selected = next;
      return next;
    }));
    return { activated: changed, recipe: selected === null ? null : summary(selected) };
  },
});
