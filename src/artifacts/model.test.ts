import { describe, expect, test } from "bun:test";
import { addArtifact, applyPatch, artifactById, makeArtifact, removeArtifact, sortByUpdated } from "./model";
import type { Artifact } from "./types";

const base = (over: Partial<Artifact> = {}): Artifact => ({
  id: "a1",
  type: "document",
  title: "Reply to the landlord",
  content: "Dear Mr. Almeida,",
  sessionId: "s1",
  projectId: null,
  createdAt: "2026-06-05T10:00:00.000Z",
  updatedAt: "2026-06-05T10:00:00.000Z",
  versions: [],
  ...over,
});

describe("artifacts/model", () => {
  test("makeArtifact fills defaults, trims the title, and starts with no versions", () => {
    const a = makeArtifact({ title: "  A draft  ", content: "Hello", sessionId: "s1" }, "a1", "2026-06-05T10:00:00.000Z");
    expect(a.id).toBe("a1");
    expect(a.type).toBe("document");
    expect(a.title).toBe("A draft");
    expect(a.projectId).toBeNull();
    expect(a.versions).toEqual([]);
    expect(a.createdAt).toBe(a.updatedAt);
  });

  test("addArtifact appends without mutating the input", () => {
    const list: Artifact[] = [];
    const next = addArtifact(list, base());
    expect(next).toHaveLength(1);
    expect(list).toHaveLength(0);
  });

  test("editing the content records the previous content as a version and bumps updatedAt", () => {
    const list = [base()];
    const next = applyPatch(list, "a1", { content: "Dear Mr. Almeida, thanks for the renewal." }, "2026-06-05T11:00:00.000Z");
    const a = artifactById(next, "a1")!;
    expect(a.content).toBe("Dear Mr. Almeida, thanks for the renewal.");
    expect(a.versions).toHaveLength(1);
    expect(a.versions[0]).toEqual({ content: "Dear Mr. Almeida,", at: "2026-06-05T10:00:00.000Z" });
    expect(a.updatedAt).toBe("2026-06-05T11:00:00.000Z");
  });

  test("a save that changes nothing adds no version and leaves the artifact untouched", () => {
    const list = [base()];
    const next = applyPatch(list, "a1", { content: "Dear Mr. Almeida," }, "2026-06-05T11:00:00.000Z");
    const a = artifactById(next, "a1")!;
    expect(a.versions).toHaveLength(0);
    expect(a.updatedAt).toBe("2026-06-05T10:00:00.000Z");
  });

  test("a title-only edit bumps updatedAt but records no version", () => {
    const list = [base()];
    const next = applyPatch(list, "a1", { title: "Landlord reply" }, "2026-06-05T11:00:00.000Z");
    const a = artifactById(next, "a1")!;
    expect(a.title).toBe("Landlord reply");
    expect(a.versions).toHaveLength(0);
    expect(a.updatedAt).toBe("2026-06-05T11:00:00.000Z");
  });

  test("patching an unknown id is a no-op", () => {
    const list = [base()];
    const next = applyPatch(list, "missing", { content: "x" }, "2026-06-05T11:00:00.000Z");
    expect(next).toEqual(list);
  });

  test("removeArtifact drops by id; sortByUpdated is newest first", () => {
    const list = [
      base({ id: "a1", updatedAt: "2026-06-05T10:00:00.000Z" }),
      base({ id: "a2", updatedAt: "2026-06-05T12:00:00.000Z" }),
    ];
    expect(removeArtifact(list, "a1").map((a) => a.id)).toEqual(["a2"]);
    expect(sortByUpdated(list).map((a) => a.id)).toEqual(["a2", "a1"]);
  });
});
