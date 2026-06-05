import type { Artifact, ArtifactPatch, NewArtifact } from "./types";

/**
 * Build an artifact from caller input, filling defaults. `id` and `now` are injected by the shell
 * (which owns randomness and the clock) so this stays pure and testable. Type defaults to "document".
 */
export function makeArtifact(input: NewArtifact, id: string, now: string): Artifact {
  return {
    id,
    type: input.type ?? "document",
    title: input.title.trim(),
    content: input.content,
    sessionId: input.sessionId,
    projectId: input.projectId ?? null,
    createdAt: now,
    updatedAt: now,
    versions: [],
  };
}

/** Append an artifact, returning a new list (the input is never mutated). */
export function addArtifact(list: readonly Artifact[], artifact: Artifact): Artifact[] {
  return [...list, artifact];
}

/**
 * Apply a patch to one artifact by id, returning a new list. Only provided fields change. A content
 * change pushes the OLD content onto the version history (so edits are retained) and bumps updatedAt;
 * a no-op patch (or unknown id) leaves the artifact untouched, so versions aren't padded by saves that
 * changed nothing.
 */
export function applyPatch(
  list: readonly Artifact[],
  id: string,
  patch: ArtifactPatch,
  now: string,
): Artifact[] {
  return list.map((artifact) => {
    if (artifact.id !== id) return artifact;
    const contentChanged = patch.content !== undefined && patch.content !== artifact.content;
    const metaChanged =
      (patch.title !== undefined && patch.title.trim() !== artifact.title) ||
      (patch.projectId !== undefined && patch.projectId !== artifact.projectId);
    if (!contentChanged && !metaChanged) return artifact;
    return {
      ...artifact,
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
      ...(patch.content !== undefined ? { content: patch.content } : {}),
      versions: contentChanged
        ? [...artifact.versions, { content: artifact.content, at: artifact.updatedAt }]
        : artifact.versions,
      updatedAt: now,
    };
  });
}

/** Remove an artifact by id, returning a new list. An unknown id is a no-op. */
export function removeArtifact(list: readonly Artifact[], id: string): Artifact[] {
  return list.filter((artifact) => artifact.id !== id);
}

/** Find an artifact by id, or undefined. */
export function artifactById(list: readonly Artifact[], id: string): Artifact | undefined {
  return list.find((artifact) => artifact.id === id);
}

/** A new list sorted by most-recently-updated first (the input is never mutated). */
export function sortByUpdated(list: readonly Artifact[]): Artifact[] {
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
