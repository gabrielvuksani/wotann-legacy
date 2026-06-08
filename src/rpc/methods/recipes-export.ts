import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { exportRecipe, recipeById } from "../../recipes/model";
import { readRecipes } from "../../recipes/store";

/** Export a recipe as a portable, inspectable JSON envelope. Local ids, source session ids, and run
 * history are intentionally omitted so sharing a workflow does not leak this machine's history. */
export const method = defineMethod({
  name: "recipes.export",
  params: z.object({ id: z.string().min(1) }).strict(),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const recipe = recipeById(await readRecipes(path), params.id);
    if (recipe === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    const share = exportRecipe(recipe);
    return { share, shareText: JSON.stringify(share, null, 2) };
  },
});
