import { z } from "zod";
import { randomUUID } from "node:crypto";
import { defineMethod } from "../method";
import { mutateArtifacts, readArtifacts } from "../../artifacts/store";
import { addArtifact, applyPatch, artifactById, makeArtifact } from "../../artifacts/model";
import { artifactToWire } from "../../artifacts/wire";
import type { ArtifactPatch, NewArtifact } from "../../artifacts/types";
import { RpcInvalidParams } from "../errors";

/**
 * Create or update an artifact, returning it with its id. With no id (or an unknown one) it creates a
 * new artifact; with a known id it patches it, recording a version when the content changes. This is
 * how the Canvas persists a draft when you open it and saves your edits. The create-or-patch decision
 * happens inside the store lock so concurrent saves can't double-create. No store -> invalid_params.
 */
export const method = defineMethod({
  name: "artifacts.upsert",
  params: z.object({
    id: z.string().optional(),
    type: z.string().optional(),
    title: z.string(),
    content: z.string(),
    sessionId: z.string(),
    projectId: z.string().nullable().optional(),
  }),
  async handle(params, ctx) {
    const path = ctx.services.artifactsPath;
    if (!path) throw new RpcInvalidParams("artifacts are not available on this daemon");
    const now = new Date().toISOString();
    const id = params.id ?? randomUUID();
    const patch: ArtifactPatch = {
      title: params.title,
      content: params.content,
      ...(params.projectId !== undefined ? { projectId: params.projectId } : {}),
    };
    const fresh: NewArtifact = {
      title: params.title,
      content: params.content,
      sessionId: params.sessionId,
      ...(params.type !== undefined ? { type: params.type } : {}),
      ...(params.projectId !== undefined ? { projectId: params.projectId } : {}),
    };
    await mutateArtifacts(path, (list) =>
      artifactById(list, id) ? applyPatch(list, id, patch, now) : addArtifact(list, makeArtifact(fresh, id, now)),
    );
    const saved = artifactById(await readArtifacts(path), id);
    return { artifact: saved ? artifactToWire(saved) : null };
  },
});
