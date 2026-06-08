import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { recipeFromShare } from "../../recipes/model";
import { mutateRecipes } from "../../recipes/store";
import { recipeShareSchema } from "../../recipes/types";

const paramsSchema = z.object({
  share: recipeShareSchema,
}).strict();

/** Import a shared recipe envelope as a fresh active recipe. Importing never grants permissions; running
 * the recipe still starts a normal consent-gated turn. */
export const method = defineMethod({
  name: "recipes.import",
  params: paramsSchema,
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const recipe = recipeFromShare(params.share, { now: new Date().toISOString() });
    await mutateRecipes(path, (recipes) => [recipe, ...recipes]);
    return { recipe };
  },
});
