import { test, expect, describe } from "bun:test";
import { listLiveModelIds } from "./list-models";

function fetchReturning(body: unknown, capture?: { url?: string; headers?: Record<string, string> }) {
  return ((url: string | URL | Request, init?: RequestInit) => {
    if (capture) {
      capture.url = String(url);
      capture.headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}));
    }
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  }) as typeof fetch;
}

describe("providers/list-models", () => {
  test("openai wire lists ids with the bearer attached", async () => {
    const seen: { url?: string; headers?: Record<string, string> } = {};
    const ids = await listLiveModelIds(
      { kind: "openai-compatible", apiKey: "sk-test", model: "gpt-5.5" },
      fetchReturning({ data: [{ id: "gpt-5.5" }, { id: "gpt-5.5-mini" }] }, seen),
    );
    expect(ids).toEqual(["gpt-5.5", "gpt-5.5-mini"]);
    expect(seen.url).toBe("https://api.openai.com/v1/models");
    expect(seen.headers?.["authorization"]).toBe("Bearer sk-test");
  });

  test("a keyless openai-wire config omits the auth header (the local-server path)", async () => {
    const seen: { url?: string; headers?: Record<string, string> } = {};
    const ids = await listLiveModelIds(
      { kind: "openai-compatible", apiKey: "", model: "llama-3", baseUrl: "http://127.0.0.1:1234/v1" },
      fetchReturning({ data: [{ id: "llama-3" }] }, seen),
    );
    expect(ids).toEqual(["llama-3"]);
    expect(seen.url).toBe("http://127.0.0.1:1234/v1/models");
    expect(seen.headers?.["authorization"]).toBeUndefined();
  });

  test("nvidia uses its hosted base by default", async () => {
    const seen: { url?: string } = {};
    await listLiveModelIds(
      { kind: "nvidia", apiKey: "nvapi-x", model: "m" },
      fetchReturning({ data: [{ id: "m" }] }, seen),
    );
    expect(seen.url).toBe("https://integrate.api.nvidia.com/v1/models");
  });

  test("gemini filters to generateContent models and strips the models/ prefix", async () => {
    const seen: { headers?: Record<string, string> } = {};
    const ids = await listLiveModelIds(
      { kind: "gemini", apiKey: "AIza-x", model: "gemini-3.5-flash" },
      fetchReturning(
        {
          models: [
            { name: "models/gemini-3.5-flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/text-embedding-005", supportedGenerationMethods: ["embedContent"] },
          ],
        },
        seen,
      ),
    );
    expect(ids).toEqual(["gemini-3.5-flash"]);
    expect(seen.headers?.["x-goog-api-key"]).toBe("AIza-x");
  });

  test("a non-ok response and a thrown fetch both fall back to null", async () => {
    const failing = (() => Promise.resolve(new Response("nope", { status: 500 }))) as unknown as typeof fetch;
    const throwing = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    expect(await listLiveModelIds({ kind: "openai-compatible", apiKey: "k", model: "m" }, failing)).toBeNull();
    expect(await listLiveModelIds({ kind: "gemini", apiKey: "k", model: "m" }, throwing)).toBeNull();
  });

  test("kinds without a listing wire return null (curated menus serve)", async () => {
    expect(await listLiveModelIds({ kind: "chatgpt-subscription", model: "gpt-5.5", authPath: "/x" })).toBeNull();
    expect(await listLiveModelIds({ kind: "scripted", replies: [] })).toBeNull();
  });
});
