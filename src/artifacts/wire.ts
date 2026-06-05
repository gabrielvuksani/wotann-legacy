import type { Artifact } from "./types";

/** The full artifact over the wire (for `artifacts.get` and an upsert reply): everything, including
 * the current content and the version history. */
export function artifactToWire(artifact: Artifact) {
  return {
    id: artifact.id,
    type: artifact.type,
    title: artifact.title,
    content: artifact.content,
    sessionId: artifact.sessionId,
    projectId: artifact.projectId,
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
    versions: artifact.versions.map((v) => ({ content: v.content, at: v.at })),
  };
}

/** A lightweight summary for the artifacts page list: no full content or history, just a preview and
 * a version count, so a long library stays cheap to fetch. */
export function artifactSummary(artifact: Artifact) {
  return {
    id: artifact.id,
    type: artifact.type,
    title: artifact.title,
    preview: artifact.content.slice(0, 160),
    sessionId: artifact.sessionId,
    projectId: artifact.projectId,
    updatedAt: artifact.updatedAt,
    versionCount: artifact.versions.length,
  };
}
