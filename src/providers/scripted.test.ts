import { test, expect, describe } from "bun:test";
import { scriptedProvider } from "./scripted";

describe("providers/scripted", () => {
  test("returns queued replies in order and records the requests", async () => {
    const p = scriptedProvider([
      { content: "", toolCalls: [{ id: "c1", name: "files.search", arguments: {} }] },
      { content: "done", toolCalls: [] },
    ]);

    const r1 = await p.complete({ messages: [], tools: [] });
    expect(r1.toolCalls[0]?.name).toBe("files.search");

    const r2 = await p.complete({ messages: [{ role: "user", content: "x" }], tools: [] });
    expect(r2.content).toBe("done");

    expect(p.calls.length).toBe(2);
    expect(p.calls[1]?.messages[0]).toEqual({ role: "user", content: "x" });
  });

  test("returns an empty final reply once the queue is exhausted", async () => {
    const p = scriptedProvider([]);
    expect(await p.complete({ messages: [], tools: [] })).toEqual({ content: "", toolCalls: [] });
  });
});
