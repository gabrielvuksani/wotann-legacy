import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { readRecipes } from "../../recipes/store";
import { recipeSummary } from "../../recipes/summary";

export const method = defineMethod({
  name: "recipes.list",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const recipes = await readRecipes(path);
    return { recipes: recipes.map(recipeSummary) };
  },
});
