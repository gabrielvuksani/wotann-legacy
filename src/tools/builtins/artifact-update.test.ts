import { describe, expect, test } from "bun:test";
import { updateArtifact } from "./artifact-update";

describe("tools/update_artifact", () => {
  test("is a safe tool (no consent gate: in-app, reversible, watched live)", () => {
    expect(updateArtifact.name).toBe("update_artifact");
    expect(updateArtifact.risk).toBe("safe");
  });

  test("calls ctx.updateArtifact with the new content and reports the saved version count", async () => {
    let received: string | undefined;
    const result = await updateArtifact.invoke(
      { content: "the warmer rewrite" },
      {
        root: "/tmp",
        updateArtifact: async (content) => {
          received = content;
          return { id: "art-1", title: "Landlord email", versionCount: 2 };
        },
      },
    );
    expect(received).toBe("the warmer rewrite");
    expect(result.ok).toBe(true);
    expect(result.content).toContain("Landlord email");
    expect(result.content).toContain("2 earlier versions");
    expect(result.data).toEqual({ artifactId: "art-1", versionCount: 2 });
  });

  test("singular wording for a single saved version", async () => {
    const result = await updateArtifact.invoke(
      { content: "x" },
      { root: "/tmp", updateArtifact: async () => ({ id: "a", title: "Doc", versionCount: 1 }) },
    );
    expect(result.content).toContain("1 earlier version saved");
    expect(result.content).not.toContain("versions");
  });

  test("fails honestly when no document is open (no ctx.updateArtifact)", async () => {
    const result = await updateArtifact.invoke({ content: "x" }, { root: "/tmp" });
    expect(result.ok).toBe(false);
    expect(result.content).toContain("no open document");
  });

  test("fails honestly when the artifact could not be saved", async () => {
    const result = await updateArtifact.invoke(
      { content: "x" },
      { root: "/tmp", updateArtifact: async () => null },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain("could not be updated");
  });

  test("rejects empty content at the boundary", async () => {
    const result = await updateArtifact.invoke(
      { content: "" },
      { root: "/tmp", updateArtifact: async () => ({ id: "a", title: "Doc", versionCount: 0 }) },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain("invalid arguments");
  });
});
