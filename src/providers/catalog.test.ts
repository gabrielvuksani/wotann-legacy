import { test, expect, describe } from "bun:test";
import { MODEL_CATALOG, defaultModel } from "./catalog";
import { isReasoningEffort } from "./effort";

describe("providers/catalog", () => {
  test("the catalog is non-empty with distinct model ids", () => {
    expect(MODEL_CATALOG.length).toBeGreaterThan(0);
    const ids = MODEL_CATALOG.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("exactly one model is the default, and defaultModel returns it", () => {
    expect(MODEL_CATALOG.filter((m) => m.isDefault).length).toBe(1);
    expect(defaultModel().isDefault).toBe(true);
    expect(defaultModel().id).toBe("gpt-5.5"); // mirrors config.ts's default
  });

  test("every model offers at least one valid, labelled reasoning effort", () => {
    for (const m of MODEL_CATALOG) {
      expect(m.efforts.length).toBeGreaterThan(0);
      for (const e of m.efforts) {
        expect(isReasoningEffort(e.value)).toBe(true);
        expect(e.label.length).toBeGreaterThan(0);
      }
    }
  });

  test("the default model offers the full Low/Medium/High/Extra High ladder (#139)", () => {
    const ladder = defaultModel().efforts;
    expect(ladder.map((e) => e.value)).toEqual(["low", "medium", "high", "xhigh"]);
    expect(ladder.find((e) => e.value === "xhigh")?.label).toBe("Extra High");
  });
});
