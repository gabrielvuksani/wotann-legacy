import { z } from "zod";
import { defineMethod } from "../method";
import { readArtifacts } from "../../artifacts/store";
import { artifactById } from "../../artifacts/model";
import { artifactToWire } from "../../artifacts/wire";

/** Fetch one artifact in full - current content plus version history - to open it in the Canvas. */
export const method = defineMethod({
  name: "artifacts.get",
  params: z.object({ id: z.string() }),
  async handle(params, ctx) {
    const path = ctx.services.artifactsPath;
    if (!path) return { artifact: null };
    const found = artifactById(await readArtifacts(path), params.id);
    return { artifact: found ? artifactToWire(found) : null };
  },
});
