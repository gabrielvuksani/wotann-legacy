import { randomUUID } from "node:crypto";
import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { mutateProjects } from "../../projects/store";
import { addProject, makeProject, projectById } from "../../projects/model";
import { projectToWire } from "../../projects/wire";

/** Create a project (a context). Name is required; color defaults to the next palette tone, and a
 * folder makes it a code project. Returns the created project. */
export const method = defineMethod({
  name: "projects.create",
  params: z.object({
    name: z.string().min(1).max(200),
    color: z.string().min(1).max(32).optional(),
    instructions: z.string().max(8000).optional(),
    folder: z.string().max(1024).nullable().optional(),
    branch: z.string().max(200).nullable().optional(),
  }),
  async handle(params, ctx) {
    const path = ctx.services.projectsPath;
    if (path === undefined) throw new RpcInvalidParams("projects store is not configured");
    const id = `prj_${randomUUID()}`;
    const createdAt = new Date().toISOString();
    const next = await mutateProjects(path, (list) => addProject(list, makeProject(params, list, id, createdAt)));
    const project = projectById(next, id);
    if (project === undefined) throw new Error("created project not found after write");
    return { project: projectToWire(project) };
  },
});
