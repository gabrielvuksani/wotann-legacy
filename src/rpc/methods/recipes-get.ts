import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { recipeById } from "../../recipes/model";
import { readRecipes } from "../../recipes/store";

export const method = defineMethod({
  name: "recipes.get",
  params: z.object({ id: z.string().min(1) }),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const recipe = recipeById(await readRecipes(path), params.id);
    if (recipe === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    return { recipe };
  },
});
