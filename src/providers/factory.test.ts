import { test, expect, describe } from "bun:test";
import { createProvider } from "./factory";

describe("providers/factory", () => {
  test("creates a scripted provider", () => {
    expect(createProvider({ kind: "scripted", replies: [] }).id).toBe("scripted");
  });

  test("creates an openai-compatible provider", () => {
    expect(createProvider({ kind: "openai-compatible", apiKey: "k", model: "m" }).id).toBe(
      "openai-compatible",
    );
  });
});
