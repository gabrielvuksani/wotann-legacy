import { describe, expect, test } from "bun:test";

import { findTextMatches } from "./find-text";
import { withTextMatchTargets } from "./text-targets";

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

  test("attaches only valid action targets to visible text matches", () => {
    const matches = [
      { index: 0, excerpt: "Launch target report" },
      { index: 42, excerpt: "Plain target copy" },
    ];

    expect(withTextMatchTargets(matches, [{ role: "button", name: "Launch target report" }, { role: "", name: "ignored" }])).toEqual([
      { index: 0, excerpt: "Launch target report", target: { role: "button", name: "Launch target report" } },
      { index: 42, excerpt: "Plain target copy" },
    ]);
  });
});
