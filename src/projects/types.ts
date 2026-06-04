import { z } from "zod";

/**
 * A project is a CONTEXT, not just a folder. It carries a name, a distinguishing color,
 * optional standing INSTRUCTIONS ("how Wotann should help here", composed into every chat
 * in it), and - for a code project - an optional folder and git branch. Conversations are
 * grouped under a project by a `project_assigned` event in their own log, so a project owns
 * no list of sessions: membership is a projection over the session logs (see assignment.ts).
 */
export const projectSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(200),
    /** A hex color (e.g. "#B0552F") rendered as the project's letter-tile in the sidebar. */
    color: z.string().min(1).max(32),
    /** Standing guidance prepended to every chat in this project. "" means none. */
    instructions: z.string().max(8000),
    /** A code project points at a folder; a plain context project has none. */
    folder: z.string().max(1024).nullable(),
    /** Optional git branch for a code project. */
    branch: z.string().max(200).nullable(),
    /** Ascending sidebar order; assigned on create, rewritten on reorder. */
    order: z.number().int().min(0),
    createdAt: z.string().min(1),
  })
  .strict();

export type Project = Readonly<z.infer<typeof projectSchema>>;

/** The whole persisted document: a flat list of projects. */
export const projectsFileSchema = z.array(projectSchema);

/** What a caller supplies to create a project; everything but the name is optional. */
export interface NewProject {
  readonly name: string;
  readonly color?: string;
  readonly instructions?: string;
  readonly folder?: string | null;
  readonly branch?: string | null;
}

/** A partial change to an existing project; absent fields are left untouched. */
export interface ProjectPatch {
  readonly name?: string;
  readonly color?: string;
  readonly instructions?: string;
  readonly folder?: string | null;
  readonly branch?: string | null;
}

/** A code project (one bound to a folder) versus a plain context project. */
export type ProjectKind = "code" | "context";
