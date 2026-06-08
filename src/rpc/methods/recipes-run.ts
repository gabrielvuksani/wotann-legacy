import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { startTurn } from "../start-turn";
import { appendEvent } from "../../sessions/store";
import { markRecipeRun, recipeById } from "../../recipes/model";
import { mutateRecipes, readRecipes } from "../../recipes/store";

export const method = defineMethod({
  name: "recipes.run",
  params: z.object({
    id: z.string().min(1),
    sessionId: z.string().min(1).max(128).optional(),
  }),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const recipe = recipeById(await readRecipes(path), params.id);
    if (recipe === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    if (recipe.status !== "active") throw new RpcInvalidParams(`recipe is not active: ${params.id}`);
    const sessionId = params.sessionId ?? `recipe-${randomUUID()}`;
    await appendEvent(ctx.services.sessionsDir, sessionId, {
      kind: "recipe_run",
      data: { recipeId: recipe.id, name: recipe.name, sourceSessionId: recipe.sourceSessionId },
    });
    const queued = ctx.turns.isActive(sessionId);
    const turnId = queued ? ctx.turns.enqueue(sessionId, recipe.prompt) : startTurn(ctx, sessionId, recipe.prompt);
    if (queued) ctx.turns.publish(sessionId, "queued", { turnId });
    const now = new Date().toISOString();
    await mutateRecipes(path, (recipes) => markRecipeRun(recipes, recipe.id, now, sessionId));
    return { accepted: true, queued, turnId, sessionId, recipeId: recipe.id };
  },
});
