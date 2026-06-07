import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { mutateRecipes } from "../../recipes/store";

export const method = defineMethod({
  name: "recipes.delete",
  params: z.object({ id: z.string().min(1) }),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    let deleted = false;
    await mutateRecipes(path, (recipes) => {
      const next = recipes.filter((recipe) => recipe.id !== params.id);
      deleted = next.length !== recipes.length;
      return next;
    });
    return { deleted };
  },
});
