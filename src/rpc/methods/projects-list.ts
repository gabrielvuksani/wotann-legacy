import { z } from "zod";
import { defineMethod } from "../method";
import { readProjects } from "../../projects/store";
import { sortByOrder } from "../../projects/model";
import { projectToWire } from "../../projects/wire";

/** List every project, ascending by sidebar order, for the projects-first sidebar. Read-only. */
export const method = defineMethod({
  name: "projects.list",
  params: z.object({}),
  async handle(_params, ctx) {
    const path = ctx.services.projectsPath;
    const projects = path ? sortByOrder(await readProjects(path)) : [];
    return { projects: projects.map(projectToWire) };
  },
});
