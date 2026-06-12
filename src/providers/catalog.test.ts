import { test, expect, describe } from "bun:test";
import { MODEL_CATALOG, catalogForProvider, defaultModel, modelSupportsEffort, modelSupportsImages } from "./catalog";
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
    for (const kind of ["gemini", "nvidia"]) {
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

  test("known NVIDIA text models are marked as not image-capable", () => {
    const menu = catalogForProvider("nvidia");
    expect(menu.find((m) => m.id === "nvidia/nemotron-3-ultra-550b-a55b")?.supportsImages).toBe(false);
    expect(modelSupportsImages("nvidia", "nvidia/nemotron-3-ultra-550b-a55b")).toBe(false);
    expect(modelSupportsImages("nvidia", "nvidia/nemotron-3-super-120b-a12b")).toBe(false);
    expect(modelSupportsImages("nvidia", "unknown/vision-model")).toBeUndefined();
  });

  test("effort capability: known empty ladders say false, known ladders say true, unknown stays unknown", () => {
    expect(modelSupportsEffort("nvidia", "nvidia/nemotron-3-ultra-550b-a55b")).toBe(false);
    expect(modelSupportsEffort("chatgpt-subscription", "gpt-5.5")).toBe(true);
    expect(modelSupportsEffort("openai-compatible", "gpt-5-turbo-new")).toBe(true); // live gpt-5 family
    expect(modelSupportsEffort("nvidia", "unknown/mystery-model")).toBeUndefined();
    expect(modelSupportsEffort("nvidia", null)).toBeUndefined();
  });
});

import { optionsForLiveIds } from "./catalog";

describe("providers/catalog optionsForLiveIds", () => {
  test("a known id keeps its curated label and ladder; unknown ids get honest fallbacks", () => {
    const options = optionsForLiveIds("nvidia", ["nvidia/nemotron-3-ultra-550b-a55b", "deepseek-ai/deepseek-v4"]);
    expect(options[0]!.label).toBe("Nemotron 3 Ultra");
    expect(options[0]!.supportsImages).toBe(false);
    expect(options[1]!.label).toBe("deepseek-v4");
    expect(options[1]!.provider).toBe("NVIDIA");
    expect(options[1]!.efforts).toEqual([]);
    expect(options[1]!.supportsImages).toBeUndefined();
  });

  test("the configured model wins the default; else the curated default; else the first", () => {
    const configured = optionsForLiveIds("gemini", ["gemini-3.1-flash-lite", "gemini-3.5-flash"], "gemini-3.1-flash-lite");
    expect(configured.find((o) => o.isDefault)?.id).toBe("gemini-3.1-flash-lite");
    const curatedDefault = optionsForLiveIds("gemini", ["gemini-3.1-flash-lite", "gemini-3.5-flash"]);
    expect(curatedDefault.find((o) => o.isDefault)?.id).toBe("gemini-3.5-flash");
    const first = optionsForLiveIds("nvidia", ["a/b", "c/d"]);
    expect(first.find((o) => o.isDefault)?.id).toBe("a/b");
  });

  test("gpt-5 family ids on the openai path carry the effort ladder; others none", () => {
    const options = optionsForLiveIds("openai-compatible", ["gpt-5.5-mini", "o4-classic"]);
    expect(options[0]!.efforts.length).toBeGreaterThan(0);
    expect(options[1]!.efforts).toEqual([]);
  });
});
