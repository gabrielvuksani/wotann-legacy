import { z } from "zod";
import { defineMethod } from "../method";
import { mutateArtifacts, readArtifacts } from "../../artifacts/store";
import { artifactById, removeArtifact } from "../../artifacts/model";

/** Forget an artifact from the library. Returns whether it existed. */
export const method = defineMethod({
  name: "artifacts.delete",
  params: z.object({ id: z.string() }),
  async handle(params, ctx) {
    const path = ctx.services.artifactsPath;
    if (!path) return { deleted: false };
    const existed = artifactById(await readArtifacts(path), params.id) !== undefined;
    if (existed) await mutateArtifacts(path, (list) => removeArtifact(list, params.id));
    return { deleted: existed };
  },
});
