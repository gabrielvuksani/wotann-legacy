import type { NewProject, Project, ProjectKind, ProjectPatch } from "./types";

/**
 * The project letter-tile palette: warm, muted, distinct tones (no purple, no neon), so two
 * projects are told apart at a glance. The first three match the locked design (clay, blue,
 * green); the rest give headroom. New projects cycle through these unless a color is given.
 */
export const PALETTE: readonly string[] = ["#B0552F", "#3F6F8F", "#5E7E48", "#A6772E", "#3F7E72"];

/** A palette color for a given creation index, wrapping when there are more projects than colors. */
export function paletteColor(index: number): string {
  return PALETTE[index % PALETTE.length]!;
}

/** The next sidebar order: one past the current maximum (0 for an empty list). */
export function nextOrder(list: readonly Project[]): number {
  return list.length === 0 ? 0 : Math.max(...list.map((p) => p.order)) + 1;
}

/**
 * Build a project from caller input, filling defaults. The `id` and `createdAt` are injected
 * by the shell (which owns randomness and the clock) so this stays pure and testable. The
 * color defaults to the next palette tone by position, the name and instructions are trimmed,
 * and folder/branch default to null (a plain context project).
 */
export function makeProject(
  input: NewProject,
  existing: readonly Project[],
  id: string,
  createdAt: string,
): Project {
  return {
    id,
    name: input.name.trim(),
    color: input.color ?? paletteColor(existing.length),
    instructions: (input.instructions ?? "").trim(),
    folder: input.folder ?? null,
    branch: input.branch ?? null,
    order: nextOrder(existing),
    createdAt,
  };
}

/** Append a project, returning a new list (the input is never mutated). */
export function addProject(list: readonly Project[], project: Project): Project[] {
  return [...list, project];
}

/**
 * Apply a patch to one project by id, returning a new list. Only provided fields change;
 * name and instructions are trimmed. An unknown id is a no-op (the list is returned as-is).
 */
export function updateProject(list: readonly Project[], id: string, patch: ProjectPatch): Project[] {
  return list.map((p) => {
    if (p.id !== id) return p;
    return {
      ...p,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.instructions !== undefined ? { instructions: patch.instructions.trim() } : {}),
      ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
      ...(patch.branch !== undefined ? { branch: patch.branch } : {}),
    };
  });
}

/**
 * Rewrite sidebar order from a sequence of ids. Listed ids take positions 0..k in that order;
 * any project not named keeps its relative order and falls in after them. Returns a new list
 * with `order` reassigned to a dense 0..n-1.
 */
export function reorderProjects(list: readonly Project[], orderedIds: readonly string[]): Project[] {
  const position = new Map(orderedIds.map((id, i) => [id, i]));
  const rank = (p: Project): number => position.get(p.id) ?? Number.POSITIVE_INFINITY;
  return [...list]
    .sort((a, b) => (rank(a) !== rank(b) ? rank(a) - rank(b) : a.order - b.order))
    .map((p, i) => ({ ...p, order: i }));
}

/** Find a project by id, or undefined. */
export function projectById(list: readonly Project[], id: string): Project | undefined {
  return list.find((p) => p.id === id);
}

/** A new list sorted by ascending sidebar order (the input is never mutated). */
export function sortByOrder(list: readonly Project[]): Project[] {
  return [...list].sort((a, b) => a.order - b.order);
}

/** A code project is one bound to a folder; everything else is a plain context project. */
export function projectKind(project: Project): ProjectKind {
  return project.folder ? "code" : "context";
}

/**
 * Render a project's standing instructions as a system-prompt block, or null when it has none.
 * Composed after the base prompt for chats in this project, so the model knows how to help here.
 */
export function renderProjectContext(project: Project): string | null {
  const instructions = project.instructions.trim();
  if (instructions.length === 0) return null;
  return `You are helping with the user's project "${project.name}". How they want you to help here:\n${instructions}`;
}
