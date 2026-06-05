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

  test("an API key provider is ready and labelled as a key", () => {
    const s = describeAuth({ kind: "openai-compatible", model: "gpt-4o-mini" });
    expect(s.ready).toBe(true);
    expect(s.label).toBe("API key");
    expect(s.model).toBe("gpt-4o-mini");
  });

  test("an unknown provider kind is still reported as ready, labelled by its kind", () => {
    const s = describeAuth({ kind: "anthropic-subscription", model: "claude-4" });
    expect(s.ready).toBe(true);
    expect(s.provider).toBe("anthropic-subscription");
    expect(s.label).toBe("anthropic-subscription");
  });
});
