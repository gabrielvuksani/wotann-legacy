import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { appendFile, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openMemoryStore } from "./store";
import { fetchWordVectors, syncRecallWordVectors } from "./embedding";
import type { MemoryStore } from "./types";

// A fake helper that answers embed_words with fixed orthogonal-ish vectors per known word and
// an empty vector for anything else, while appending one line per invocation so tests can
// assert how many times the daemon actually spawned it.
async function withFakeEmbedder(dir: string, run: (callLog: string) => Promise<void>): Promise<void> {
  const previous = process.env["AGENT_CU_BIN"];
  const bin = join(dir, "wotann-cu");
  const callLog = join(dir, "calls.log");
  await writeFile(
    bin,
    `#!/bin/sh
echo "call" >> ${JSON.stringify(callLog)}
bun -e '
const cmd = JSON.parse(process.argv[1]);
const known = { coffee: [1, 0.1, 0], espresso: [0.95, 0.12, 0], weather: [0, 1, 0.1] };
const vectors = (cmd.words ?? []).map((w) => known[w] ?? []);
console.log(JSON.stringify({ ok: true, vectors, dim: 3 }));
' "$1"
`,
  );
  await chmod(bin, 0o755);
  await appendFile(callLog, ""); // exists even before the first call
  process.env["AGENT_CU_BIN"] = bin;
  try {
    await run(callLog);
  } finally {
    if (previous === undefined) delete process.env["AGENT_CU_BIN"];
    else process.env["AGENT_CU_BIN"] = previous;
  }
}

async function callCount(callLog: string): Promise<number> {
  const text = await readFile(callLog, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line === "call").length;
}

describe("memory/embedding", () => {
  let dir: string;
  let store: MemoryStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-embed-"));
    store = openMemoryStore(join(dir, "memory.db"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("fetchWordVectors returns unit vectors and empty for out-of-vocabulary words", async () => {
    await withFakeEmbedder(dir, async () => {
      const fetched = await fetchWordVectors(["coffee", "cortado"]);
      expect(fetched).not.toBeNull();
      const coffee = fetched?.get("coffee");
      expect(coffee?.length).toBe(3);
      const magnitude = Math.sqrt([...coffee!].reduce((s, v) => s + v * v, 0));
      expect(magnitude).toBeCloseTo(1, 5);
      expect(fetched?.get("cortado")?.length).toBe(0);
    });
  });

  test("a missing helper means lexical-only: null, never an error or fake vectors", async () => {
    const previous = process.env["AGENT_CU_BIN"];
    process.env["AGENT_CU_BIN"] = join(dir, "definitely-missing");
    try {
      expect(await fetchWordVectors(["coffee"])).toBeNull();
      expect(await syncRecallWordVectors(store, "espresso please")).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env["AGENT_CU_BIN"];
      else process.env["AGENT_CU_BIN"] = previous;
    }
  });

  test("syncRecallWordVectors backfills the dictionary once, then serves from the store", async () => {
    store.remember({ kind: "preference", text: "Takes the coffee black", source: "s" });
    await withFakeEmbedder(dir, async (callLog) => {
      const first = await syncRecallWordVectors(store, "espresso");
      expect([...(first?.keys() ?? [])]).toEqual(["espresso"]);
      expect(await callCount(callLog)).toBe(1);

      // Same query again: every word (query + memories) is already in the dictionary -
      // including the OOV misses - so no second helper spawn happens.
      const second = await syncRecallWordVectors(store, "espresso");
      expect(second?.size).toBe(1);
      expect(await callCount(callLog)).toBe(1);

      // The dictionary now powers semantic-only recall end to end.
      const hits = store.search("espresso", 2, { queryWordVectors: second! });
      expect(hits[0]?.text).toContain("coffee");
    });
  });

  test("a query with no in-vocabulary words reports lexical-only instead of an empty map", async () => {
    await withFakeEmbedder(dir, async () => {
      expect(await syncRecallWordVectors(store, "zzqx blorp")).toBeUndefined();
    });
  });
});
