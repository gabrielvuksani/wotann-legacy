import { test, expect, describe } from "bun:test";

import { sseFrame } from "./sse";

describe("daemon/sse sseFrame", () => {
  test("encodes a named event with JSON data and a blank-line terminator", () => {
    expect(sseFrame("delta", { text: "hi" })).toBe('event: delta\ndata: {"text":"hi"}\n\n');
  });

  test("keeps the payload on a SINGLE data line (JSON escapes newlines, so SSE framing stays intact)", () => {
    const frame = sseFrame("event", { kind: "x", note: "a\nb" });
    const dataLines = frame.split("\n").filter((l) => l.startsWith("data: "));
    expect(dataLines).toHaveLength(1);
    expect(frame.endsWith("\n\n")).toBe(true);
  });

  test("round-trips: the data line parses back to the original object", () => {
    const original = { kind: "tool_result", data: { ok: true, content: "done" } };
    const frame = sseFrame("event", original);
    const dataLine = frame.split("\n").find((l) => l.startsWith("data: "))!;
    expect(JSON.parse(dataLine.slice("data: ".length))).toEqual(original);
  });
});
