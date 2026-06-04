import type { Json } from "../shared/json";
import type { SessionEvent } from "../sessions/types";

/** The event kind that files a session under a project (or clears it when projectId is null). */
export const PROJECT_ASSIGNED = "project_assigned";

/** Read a well-formed `{ projectId }` payload, tolerating anything else (returns undefined). */
function readAssignment(data: Json): string | null | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  if (!("projectId" in data)) return undefined;
  const value = (data as { projectId?: unknown }).projectId;
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

/**
 * Which project a session belongs to, as a projection over its append-only log: the latest
 * valid `project_assigned` event wins (so a chat can be moved, or cleared back to a loose chat
 * with a null assignment). No assignment, or only malformed ones, means an unfiled chat (null).
 */
export function projectOfSession(events: readonly SessionEvent[]): string | null {
  let current: string | null = null;
  for (const event of events) {
    if (event.kind !== PROJECT_ASSIGNED) continue;
    const assignment = readAssignment(event.data);
    if (assignment !== undefined) current = assignment;
  }
  return current;
}
