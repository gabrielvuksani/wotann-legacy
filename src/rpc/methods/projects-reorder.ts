import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { mutateProjects } from "../../projects/store";
import { reorderProjects, sortByOrder } from "../../projects/model";
import { projectToWire } from "../../projects/wire";

/** Reorder the sidebar from a sequence of project ids; any unlisted project keeps its relative
 * place after the listed ones. Returns the full list in its new order. */
export const method = defineMethod({
  name: "projects.reorder",
  params: z.object({
    orderedIds: z.array(z.string().min(1).max(128)).min(1),
  }),
  async handle(params, ctx) {
    const path = ctx.services.projectsPath;
    if (path === undefined) throw new RpcInvalidParams("projects store is not configured");
    const next = await mutateProjects(path, (list) => reorderProjects(list, params.orderedIds));
    return { projects: sortByOrder(next).map(projectToWire) };
  },
});
