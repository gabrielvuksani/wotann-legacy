import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { readRecipes } from "../../recipes/store";

export const method = defineMethod({
  name: "recipes.list",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const recipes = await readRecipes(path);
    return {
      recipes: recipes.map((recipe) => ({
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
      })),
    };
  },
});
