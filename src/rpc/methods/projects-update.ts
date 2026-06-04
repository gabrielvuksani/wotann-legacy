import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { mutateProjects } from "../../projects/store";
import { projectById, updateProject } from "../../projects/model";
import { projectToWire } from "../../projects/wire";

/** Update a project's fields (any subset). Folder and branch accept null to un-code a project.
 * An unknown id is rejected before anything is written. Returns the updated project. */
export const method = defineMethod({
  name: "projects.update",
  params: z.object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(200).optional(),
    color: z.string().min(1).max(32).optional(),
    instructions: z.string().max(8000).optional(),
    folder: z.string().max(1024).nullable().optional(),
    branch: z.string().max(200).nullable().optional(),
  }),
  async handle(params, ctx) {
    const path = ctx.services.projectsPath;
    if (path === undefined) throw new RpcInvalidParams("projects store is not configured");
    const { id, ...patch } = params;
    const next = await mutateProjects(path, (list) => {
      // Reject an unknown id from inside the transform: it throws before the write, so a bad
      // update never rewrites the store (and never silently creates a phantom project).
      if (projectById(list, id) === undefined) throw new RpcInvalidParams(`unknown project: ${id}`);
      return updateProject(list, id, patch);
    });
    const project = projectById(next, id);
    if (project === undefined) throw new Error("updated project not found after write");
    return { project: projectToWire(project) };
  },
});
