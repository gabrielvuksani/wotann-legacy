import { describe, expect, test } from "bun:test";
import { askQuestion } from "./ask-question";

describe("tools/ask_question", () => {
  test("is a safe tool (asking crosses no boundary; offered at every access level)", () => {
    expect(askQuestion.name).toBe("ask_question");
    expect(askQuestion.risk).toBe("safe");
  });

  test("calls ctx.askUser with the question and options, and returns the answer as content", async () => {
    let asked: { question?: string; options?: readonly string[] } = {};
    const result = await askQuestion.invoke(
      { question: "Which airport should I fly from?", options: ["JFK", "EWR"] },
      {
        root: "/tmp",
        askUser: async (question, options) => {
          asked = { question, options };
          return "EWR";
        },
      },
    );
    expect(asked.question).toBe("Which airport should I fly from?");
    expect(asked.options).toEqual(["JFK", "EWR"]);
    expect(result.ok).toBe(true);
    expect(result.content).toBe("EWR");
    expect(result.data).toEqual({ question: "Which airport should I fly from?", answer: "EWR" });
  });

  test("works with no options (a free-text question gets an empty options list)", async () => {
    let seenOptions: readonly string[] | undefined;
    const result = await askQuestion.invoke(
      { question: "What is your home address?" },
      {
        root: "/tmp",
        askUser: async (_question, options) => {
          seenOptions = options;
          return "12 Main St";
        },
      },
    );
    expect(seenOptions).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.content).toBe("12 Main St");
  });

  test("when the user does not answer (null), it returns a clear non-answer the model can act on", async () => {
    const result = await askQuestion.invoke(
      { question: "Are you still there?" },
      { root: "/tmp", askUser: async () => null },
    );
    expect(result.ok).toBe(true);
    expect(result.content.toLowerCase()).toContain("did not answer");
  });

  test("fails honestly when asking is not possible in this context (no ctx.askUser)", async () => {
    const result = await askQuestion.invoke({ question: "anything?" }, { root: "/tmp" });
    expect(result.ok).toBe(false);
    expect(result.content.toLowerCase()).toContain("cannot ask");
  });

  test("rejects an empty question at the boundary", async () => {
    const result = await askQuestion.invoke(
      { question: "" },
      { root: "/tmp", askUser: async () => "x" },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain("invalid arguments");
  });

  test("caps the number of options (a question is a short choice, not a long menu)", async () => {
    const tooMany = Array.from({ length: 9 }, (_, i) => `option ${i}`);
    const result = await askQuestion.invoke(
      { question: "Pick one", options: tooMany },
      { root: "/tmp", askUser: async () => "x" },
    );
    expect(result.ok).toBe(false);
    expect(result.content).toContain("invalid arguments");
  });
});
