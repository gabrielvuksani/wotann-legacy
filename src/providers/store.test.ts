import { test, expect, describe } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  describeProviders,
  readProviderStoreSync,
  removeProvider,
  setActiveProvider,
  upsertProvider,
  writeProviderStore,
} from "./store";

describe("providers/store", () => {
  test("a v1 keyed choice migrates to a one-entry v2 store on read", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-store-"));
    const path = join(dir, "provider.json");
    try {
      await writeFile(path, JSON.stringify({ kind: "nvidia", apiKey: "nvapi-x", model: "m" }));
      const store = readProviderStoreSync(path);
      expect(store).toEqual({ version: 2, active: "nvidia", providers: { nvidia: { kind: "nvidia", apiKey: "nvapi-x", model: "m" } } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a v1 plan choice migrates to an active subscription", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-store-plan-"));
    const path = join(dir, "provider.json");
    try {
      await writeFile(path, JSON.stringify({ kind: "plan" }));
      expect(readProviderStoreSync(path)?.active).toBe("chatgpt-subscription");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("upsert keeps every other configured provider and activates the new one", () => {
    const withNvidia = upsertProvider(null, { kind: "nvidia", apiKey: "nvapi-x", model: "m" });
    const withBoth = upsertProvider(withNvidia, { kind: "ollama", model: "gemma4:e4b" });
    expect(withBoth.active).toBe("ollama");
    expect(withBoth.providers["nvidia"]).toEqual({ kind: "nvidia", apiKey: "nvapi-x", model: "m" });
  });

  test("setActive switches only among configured kinds; the plan is always available", () => {
    const store = upsertProvider(null, { kind: "nvidia", apiKey: "nvapi-x", model: "m" });
    expect(setActiveProvider(store, "gemini")).toBeNull();
    expect(setActiveProvider(store, "chatgpt-subscription")?.active).toBe("chatgpt-subscription");
    const back = setActiveProvider(setActiveProvider(store, "chatgpt-subscription"), "nvidia");
    expect(back?.active).toBe("nvidia");
    expect(back?.providers["nvidia"]).toBeDefined(); // the key survived the round trip
  });

  test("removing the active provider falls back to the plan", () => {
    const store = upsertProvider(null, { kind: "gemini", apiKey: "AIza-x", model: "gemini-3.5-flash" });
    const removed = removeProvider(store, "gemini");
    expect(removed.active).toBe("chatgpt-subscription");
    expect(removed.providers["gemini"]).toBeUndefined();
  });

  test("describeProviders never exposes keys and is written owner-only", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-store-desc-"));
    const path = join(dir, "provider.json");
    try {
      const store = upsertProvider(null, { kind: "nvidia", apiKey: "nvapi-secret", model: "m" });
      await writeProviderStore(path, store);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      const described = describeProviders(store);
      expect(JSON.stringify(described)).not.toContain("nvapi-secret");
      expect(described[0]).toEqual({ kind: "nvidia", model: "m", baseUrl: null, active: true });
      expect(readProviderStoreSync(path)).toEqual(store); // v2 round trip
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
