import { z } from "zod";
import type { Recipe } from "../../recipes/types";
import { mutateRecipes } from "../../recipes/store";
import { recipeSummary } from "../../recipes/summary";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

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
    // Unknown id is an error, matching get/export/run/schedule/preapprove - never a silent no-op.
    if (selected === null) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    return { activated: changed, recipe: recipeSummary(selected) };
  },
});
