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

  test("creates a chatgpt-subscription provider", () => {
    expect(
      createProvider({ kind: "chatgpt-subscription", model: "gpt-5.5", authPath: "/tmp/x.json" }).id,
    ).toBe("chatgpt-subscription");
  });
});
