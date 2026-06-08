import { describe, expect, test } from "bun:test";

import { findTextMatches } from "./find-text";

describe("browser/find-text", () => {
  test("finds case-insensitive matches with bounded snippets", () => {
    const matches = findTextMatches(
      "Alpha launch notes. Beta section has Launch details. Gamma launch wrap-up.",
      "launch",
      { limit: 2, contextChars: 20 },
    );

    expect(matches).toEqual([
      { index: 6, excerpt: "Alpha launch notes. Beta section ..." },
      { index: 37, excerpt: "... Beta section has Launch details. Gamma launch ..." },
    ]);
  });

  test("returns no matches for blank or absent queries", () => {
    expect(findTextMatches("hello world", " ")).toEqual([]);
    expect(findTextMatches("hello world", "missing")).toEqual([]);
  });
});
