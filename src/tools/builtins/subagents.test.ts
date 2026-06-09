import { describe, expect, test } from "bun:test";
import { askSubagents } from "./subagents";

describe("tools/ask_subagents", () => {
  test("is safe because it only asks no-tool read-only model workers for perspective", () => {
    expect(askSubagents.name).toBe("ask_subagents");
    expect(askSubagents.risk).toBe("safe");
  });

  test("fails honestly when the runtime has no subagent runner", async () => {
    const result = await askSubagents.invoke(
      {
        task: "Review this plan.",
        agents: [
          { name: "Security", focus: "Find safety risks." },
          { name: "UX", focus: "Find clarity risks." },
        ],
      },
      { root: "/tmp" },
    );
    expect(result.ok).toBe(false);
    expect(result.content.toLowerCase()).toContain("not available");
  });

  test("returns bounded specialist findings and structured provenance", async () => {
    const result = await askSubagents.invoke(
      {
        task: "Choose the next implementation slice.",
        context: "We have three candidate tasks.",
        agents: [
          { name: "Product", focus: "User value." },
          { name: "Safety", focus: "Trust boundary." },
        ],
      },
      {
        root: "/tmp",
        runSubagents: async (input) => [
          { ...input.agents[0]!, ok: true, content: "Findings: ship the visible value first." },
          { ...input.agents[1]!, ok: true, content: "Risks: keep it read-only until reviewed." },
        ],
      },
    );
    expect(result.ok).toBe(true);
    expect(result.content).toContain("Product (ok)");
    expect(result.content).toContain("Safety (ok)");
    expect(result.data).toEqual({
      task: "Choose the next implementation slice.",
      agentCount: 2,
      okCount: 2,
      agents: [
        { name: "Product", focus: "User value.", ok: true },
        { name: "Safety", focus: "Trust boundary.", ok: true },
      ],
    });
  });

  test("requires at least two uniquely named specialists", async () => {
    const one = await askSubagents.invoke(
      { task: "Review.", agents: [{ name: "Only", focus: "Everything." }] },
      { root: "/tmp", runSubagents: async () => [] },
    );
    expect(one.ok).toBe(false);
    expect(one.content).toContain("invalid arguments");

    const duplicate = await askSubagents.invoke(
      {
        task: "Review.",
        agents: [
          { name: "UX", focus: "Clarity." },
          { name: "ux", focus: "Also clarity." },
        ],
      },
      { root: "/tmp", runSubagents: async () => [] },
    );
    expect(duplicate.ok).toBe(false);
    expect(duplicate.content).toContain("agent names must be unique");
  });
});
