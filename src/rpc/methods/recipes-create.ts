import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { readEvents } from "../../sessions/store";
import { mutateRecipes } from "../../recipes/store";
import { recipeFromSession } from "../../recipes/model";

export const method = defineMethod({
  name: "recipes.create",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    name: z.string().min(1).max(120).optional(),
    description: z.string().max(1000).optional(),
  }),
  async handle(params, ctx) {
    const path = ctx.services.recipesPath;
    if (path === undefined) throw new RpcInvalidParams("recipes store is not configured");
    const events = await readEvents(ctx.services.sessionsDir, params.sessionId);
    if (events.length === 0) throw new RpcInvalidParams(`unknown or empty session: ${params.sessionId}`);
    const recipe = recipeFromSession(params.sessionId, events, {
      name: params.name,
      description: params.description,
      now: new Date().toISOString(),
    });
    await mutateRecipes(path, (recipes) => [recipe, ...recipes]);
    return { recipe };
  },
});
