import { z } from "zod";

/**
 * A retained, editable thing the agent made that you review or work on - a draft, a document, later a
 * comparison or a set of file changes. Unlike a chat message it persists with an id and a version
 * history, so it can be reopened, edited, and reused across conversations. The Canvas renders it and
 * the artifacts page lists them. `type` selects the renderer (only "document" for now; more come when
 * the daemon emits structured data).
 */
export const artifactVersionSchema = z.object({
  content: z.string(),
  at: z.string(), // ISO timestamp of when this content was replaced
});

export const artifactSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  title: z.string(),
  content: z.string(),
  /** The conversation that produced it, so the artifact links back to where it came from. */
  sessionId: z.string(),
  projectId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Prior contents, newest last - the edit history that makes an artifact retainable. */
  versions: z.array(artifactVersionSchema),
});

export const artifactsFileSchema = z.array(artifactSchema);

export type ArtifactVersion = z.infer<typeof artifactVersionSchema>;
export type Artifact = z.infer<typeof artifactSchema>;

/** Caller input to create an artifact; the shell fills id/timestamps/versions. */
export interface NewArtifact {
  readonly type?: string;
  readonly title: string;
  readonly content: string;
  readonly sessionId: string;
  readonly projectId?: string | null;
}

/** A partial edit; only provided fields change. A content change records a version. */
export interface ArtifactPatch {
  readonly title?: string;
  readonly content?: string;
  readonly projectId?: string | null;
}
