import { describe, expect, test } from "bun:test";
import { makeComparison } from "./artifact-comparison";

describe("tools/make_comparison", () => {
  test("is a safe tool (creates an in-app, reversible artifact)", () => {
    expect(makeComparison.name).toBe("make_comparison");
    expect(makeComparison.risk).toBe("safe");
  });

  test("creates a comparison artifact from columns + rows", async () => {
    let captured: { type: string; title: string; content: string } | undefined;
    const result = await makeComparison.invoke(
      {
        title: "Hotels",
        columns: ["Name", "Price", "Rating"],
        rows: [["Hotel A", "$120", "4.5"], ["Hotel B", "$95", "4.2"]],
      },
      {
        root: "/tmp",
        createArtifact: async (input) => {
          captured = input;
          return { id: "cmp-1" };
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(captured?.type).toBe("comparison");
    expect(captured?.title).toBe("Hotels");
    const parsed = JSON.parse(captured?.content ?? "{}");
    expect(parsed.columns).toEqual(["Name", "Price", "Rating"]);
    expect(parsed.rows.length).toBe(2);
    expect(result.data).toEqual({ artifactId: "cmp-1", type: "comparison" });
  });

  test("rejects a row whose width does not match the columns", async () => {
    const result = await makeComparison.invoke(
      { columns: ["A", "B", "C"], rows: [["1", "2"]] }, // 2 cells but 3 columns
      { root: "/tmp", createArtifact: async () => ({ id: "x" }) },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain("cell");
  });

  test("titles default when none is given", async () => {
    let captured: { title: string } | undefined;
    await makeComparison.invoke(
      { columns: ["A", "B"], rows: [["1", "2"]] },
      { root: "/tmp", createArtifact: async (input) => { captured = input; return { id: "x" }; } },
    );
    expect(captured?.title).toBe("Comparison");
  });

  test("fails honestly when the artifact store is unavailable", async () => {
    const result = await makeComparison.invoke(
      { columns: ["A", "B"], rows: [["1", "2"]] },
      { root: "/tmp" },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain("not available");
  });
});
