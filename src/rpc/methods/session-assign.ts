import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { appendEvent } from "../../sessions/store";
import { readProjects } from "../../projects/store";
import { projectById } from "../../projects/model";
import { PROJECT_ASSIGNED } from "../../projects/assignment";

/**
 * File a session under a project (or pass projectId: null to clear it back to a loose chat). Writes
 * a `project_assigned` event to the session's log, the same append-only source of truth the driver
 * reads to compose the project's instructions into the turn. A session need not exist yet - the
 * first screen can file a brand-new conversation under a project before its first message.
 */
export const method = defineMethod({
  name: "session.assign",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    projectId: z.string().min(1).max(128).nullable(),
  }),
  async handle(params, ctx) {
    const { sessionId, projectId } = params;
    if (projectId !== null) {
      const path = ctx.services.projectsPath;
      if (path === undefined) throw new RpcInvalidParams("projects store is not configured");
      if (projectById(await readProjects(path), projectId) === undefined) {
        throw new RpcInvalidParams(`unknown project: ${projectId}`);
      }
    }
    await appendEvent(ctx.services.sessionsDir, sessionId, { kind: PROJECT_ASSIGNED, data: { projectId } });
    return { ok: true, sessionId, projectId };
  },
});
