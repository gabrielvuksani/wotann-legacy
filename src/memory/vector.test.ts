import { describe, expect, test } from "bun:test";

import { vectorRecallScore } from "./vector";

describe("memory/vector local recall", () => {
  test("scores fuzzy spellings above unrelated text", () => {
    const target = "Gabriel prefers espresso before deep work.";

    expect(vectorRecallScore("expresso", target)).toBeGreaterThan(vectorRecallScore("dentist", target));
  });

  test("uses small zero-cost semantic hints for common personal-memory language", () => {
    const target = "Gabriel prefers espresso before deep work.";

    expect(vectorRecallScore("coffee focus", target)).toBeGreaterThan(0.24);
  });
});
