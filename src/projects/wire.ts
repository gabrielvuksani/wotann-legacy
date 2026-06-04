import type { Json } from "../shared/json";
import { projectKind } from "./model";
import type { Project } from "./types";

/**
 * Map a project to its wire shape for the RPC boundary. Returns `Record<string, Json>` (which
 * widens to `Json`, unlike a named interface) and adds the derived `kind` so a client can tell a
 * code project from a plain context one without re-deriving it.
 */
export function projectToWire(project: Project): Record<string, Json> {
  return {
    id: project.id,
    name: project.name,
    color: project.color,
    instructions: project.instructions,
    folder: project.folder,
    branch: project.branch,
    order: project.order,
    createdAt: project.createdAt,
    kind: projectKind(project),
  };
}
