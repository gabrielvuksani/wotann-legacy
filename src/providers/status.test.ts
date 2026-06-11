import { test, expect, describe } from "bun:test";
import { describeAuth } from "./status";

describe("providers/status", () => {
  test("not signed in (null) is not ready and prompts to sign in", () => {
    const s = describeAuth(null);
    expect(s.ready).toBe(false);
    expect(s.provider).toBeNull();
    expect(s.model).toBeNull();
    expect(s.detail.toLowerCase()).toContain("sign in");
  });

  test("a ChatGPT subscription is ready and names the model", () => {
    const s = describeAuth({ kind: "chatgpt-subscription", model: "gpt-5.5" });
    expect(s.ready).toBe(true);
    expect(s.provider).toBe("chatgpt-subscription");
    expect(s.model).toBe("gpt-5.5");
    expect(s.label).toBe("ChatGPT");
    expect(s.detail).toContain("gpt-5.5");
  });

  test("an API key provider is ready and labelled by its provider name", () => {
    const s = describeAuth({ kind: "openai-compatible", model: "gpt-4o-mini" });
    expect(s.ready).toBe(true);
    expect(s.label).toBe("OpenAI key");
    expect(s.model).toBe("gpt-4o-mini");
    expect(s.detail).toContain("OpenAI key");
  });

  test("a catalog model id reads as its friendly name in the detail, raw id preserved in model", () => {
    const s = describeAuth({ kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" });
    expect(s.label).toBe("NVIDIA key");
    expect(s.model).toBe("nvidia/nemotron-3-ultra-550b-a55b");
    expect(s.detail).toContain("Nemotron 3 Ultra");
    expect(s.detail).toContain("Text-only model");
    expect(s.detail).toContain("screen images");
    expect(s.detail).not.toContain("550b");
  });

  test("an off-catalog model id falls back to the raw id in the detail", () => {
    const s = describeAuth({ kind: "gemini", model: "gemini-self-hosted" });
    expect(s.label).toBe("Google key");
    expect(s.detail).toContain("gemini-self-hosted");
  });

  test("an unknown provider kind is ready but speaks plain language, not the raw adapter id", () => {
    const s = describeAuth({ kind: "future-subscription", model: "model-x" });
    expect(s.ready).toBe(true);
    expect(s.provider).toBe("future-subscription"); // the machine field keeps the raw kind
    expect(s.label).toBe("Custom provider");
    expect(s.detail).not.toContain("future-subscription");
    expect(s.detail).toContain("model-x");
  });

  test("local servers speak as themselves, with the privacy point made", () => {
    const s = describeAuth({ kind: "lmstudio", model: "llama-3.3-8b" });
    expect(s.ready).toBe(true);
    expect(s.label).toBe("LM Studio");
    expect(s.detail).toContain("locally");
    expect(s.detail).toContain("llama-3.3-8b");
    expect(describeAuth({ kind: "ollama", model: "qwen3:8b" }).label).toBe("Ollama");
  });
});
