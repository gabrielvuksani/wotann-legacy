import { z } from "zod";
import type { Recipe } from "../../recipes/types";
import { setRecipePreapproval } from "../../recipes/model";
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

/** Mark an active recipe as explicitly pre-approved for action-mode scheduling. This does not bypass
 * consent by itself; it only gates creation of scheduled `act` goals from a recipe. */
export const method = defineMethod({
  name: "recipes.preapprove",
  params: z.object({ id: z.string().min(1), enabled: z.boolean() }).strict(),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const now = new Date().toISOString();
    const next = await mutateRecipes(path, (recipes) => {
      const current = recipes.find((recipe) => recipe.id === params.id);
      if (current === undefined) return [...recipes];
      if (params.enabled && current.status !== "active") throw new RpcInvalidParams(`recipe is not active: ${params.id}`);
      return setRecipePreapproval(recipes, params.id, params.enabled, now);
    });
    const selected = next.find((recipe) => recipe.id === params.id);
    if (selected === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    return { preapproved: selected.preapprovedAt !== null, recipe: summary(selected) };
  },
});
