import { z } from "zod";
import { setRecipePreapproval } from "../../recipes/model";
import { mutateRecipes } from "../../recipes/store";
import { recipeSummary } from "../../recipes/summary";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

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
      // Throwing here aborts BEFORE the store is rewritten - an unknown id must not touch the file.
      if (current === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
      if (params.enabled && current.status !== "active") throw new RpcInvalidParams(`recipe is not active: ${params.id}`);
      return setRecipePreapproval(recipes, params.id, params.enabled, now);
    });
    const selected = next.find((recipe) => recipe.id === params.id);
    if (selected === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    return { preapproved: selected.preapprovedAt !== null, recipe: recipeSummary(selected) };
  },
});
