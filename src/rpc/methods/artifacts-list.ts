import { z } from "zod";
import { defineMethod } from "../method";
import { readArtifacts } from "../../artifacts/store";
import { sortByUpdated } from "../../artifacts/model";
import { artifactSummary } from "../../artifacts/wire";

/**
 * List artifact summaries, most-recently-updated first, for the artifacts page. Optionally narrow to
 * one conversation or project. Summaries omit the full content and history so a long library is cheap.
 */
export const method = defineMethod({
  name: "artifacts.list",
  params: z.object({ sessionId: z.string().optional(), projectId: z.string().optional() }),
  async handle(params, ctx) {
    const path = ctx.services.artifactsPath;
    if (!path) return { artifacts: [] };
    let list = sortByUpdated(await readArtifacts(path));
    if (params.sessionId !== undefined) list = list.filter((a) => a.sessionId === params.sessionId);
    if (params.projectId !== undefined) list = list.filter((a) => a.projectId === params.projectId);
    return { artifacts: list.map(artifactSummary) };
  },
});
