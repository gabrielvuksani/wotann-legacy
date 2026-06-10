import { test, expect, describe } from "bun:test";
import { MODEL_CATALOG, catalogForProvider, defaultModel } from "./catalog";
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

describe("providers/catalogForProvider", () => {
  test("each API-key provider gets a distinct menu with exactly one default", () => {
    for (const kind of ["anthropic", "gemini", "nvidia"]) {
      const menu = catalogForProvider(kind);
      expect(menu.length).toBeGreaterThan(0);
      expect(menu.filter((m) => m.isDefault).length).toBe(1);
      const ids = menu.map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const m of menu) for (const e of m.efforts) expect(isReasoningEffort(e.value)).toBe(true);
    }
  });

  test("unknown and undefined kinds fall back to the OpenAI-path catalog", () => {
    expect(catalogForProvider(undefined)).toBe(MODEL_CATALOG);
    expect(catalogForProvider("chatgpt-subscription")).toBe(MODEL_CATALOG);
  });

  test("nvidia offers no effort ladder (not part of the NIM contract)", () => {
    const menu = catalogForProvider("nvidia");
    for (const m of menu) expect(m.efforts).toEqual([]);
    expect(defaultModel(menu).id).toBe("nvidia/nemotron-3-ultra-550b-a55b");
  });
});
