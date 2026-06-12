import { test, expect, describe } from "bun:test";

import { buildMemoryExtractionMessages, ephemeralInstruction, extractMemories, parseModelMemories } from "./capture";

describe("memory/capture extractMemories", () => {
  test("captures an explicit 'remember that ...' request as a fact", () => {
    expect(extractMemories("Please remember that my dentist is Dr. Smith")).toContainEqual({
      kind: "fact",
      text: "my dentist is Dr. Smith",
    });
  });

  test("captures 'remember to ...' too", () => {
    expect(extractMemories("remember to renew the passport")).toContainEqual({
      kind: "fact",
      text: "renew the passport",
    });
  });

  test("captures a clear name statement as profile", () => {
    expect(extractMemories("Hi, my name is Gabriel and nice to meet you")).toContainEqual({
      kind: "profile",
      text: "Your name is Gabriel",
    });
  });

  test("captures a location statement as profile", () => {
    expect(extractMemories("I live in Brooklyn these days")).toContainEqual({
      kind: "profile",
      text: "You live in Brooklyn",
    });
  });

  test("does NOT invent memories from fuzzy or rhetorical text (no false positives)", () => {
    expect(extractMemories("I like to think about the weather sometimes")).toEqual([]);
    expect(extractMemories("what do you know about me?")).toEqual([]);
    expect(extractMemories("remember when we talked earlier?")).toEqual([]); // 'remember when' is rhetorical
    expect(extractMemories("can you remember things?")).toEqual([]);
  });

  test("a trailing 'remember that.' with nothing to capture yields nothing", () => {
    expect(extractMemories("I take my coffee black. Please remember that.")).toEqual([]);
  });

  test("is conservative: at most one per rule, deduped", () => {
    const out = extractMemories("My name is Gabriel. My name is Gabriel.");
    expect(out.filter((m) => m.kind === "profile").length).toBe(1);
  });

  test("builds a tool-less extraction prompt from the completed turn", () => {
    const messages = buildMemoryExtractionMessages({
      userText: "I prefer window seats on morning flights.",
      assistantText: "Noted.",
    });
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[1]?.content).toContain("I prefer window seats");
    expect(messages[1]?.content).toContain("Noted.");
  });

  test("parses model-assisted memories only when evidence appears in the turn", () => {
    const out = parseModelMemories(
      JSON.stringify({
        memories: [
          {
            kind: "preference",
            text: "You prefer window seats on morning flights",
            evidence: "I prefer window seats on morning flights.",
          },
          {
            kind: "fact",
            text: "You own a red boat",
            evidence: "I own a red boat",
          },
        ],
      }),
      "User: I prefer window seats on morning flights.\nAssistant: Got it.",
    );

    expect(out).toEqual([
      {
        kind: "preference",
        text: "You prefer window seats on morning flights",
      },
    ]);
  });

  test("model-assisted memory parsing refuses obvious secrets", () => {
    const out = parseModelMemories(
      JSON.stringify({
        memories: [
          {
            kind: "fact",
            text: "Your password is correct-horse-battery-staple",
            evidence: "my password is correct-horse-battery-staple",
          },
        ],
      }),
      "User: my password is correct-horse-battery-staple",
    );
    expect(out).toEqual([]);
  });

  test("ephemeralInstruction flags one-off reply instructions and tests, not durable preferences", () => {
    expect(ephemeralInstruction("You prefer the assistant to reply with exactly 'compact'")).toBe(true);
    expect(ephemeralInstruction("Reply with exactly the word 'density'")).toBe(true);
    expect(ephemeralInstruction("Say exactly crisp")).toBe(true);
    expect(ephemeralInstruction("You said this is a test")).toBe(true);
    expect(ephemeralInstruction("In your next reply, use bullet points")).toBe(true);
    expect(ephemeralInstruction("Gabriel takes his coffee black")).toBe(false);
    expect(ephemeralInstruction("You prefer quiet hotels")).toBe(false);
    expect(ephemeralInstruction("You want answers to be concise")).toBe(false);
  });

  test("model-assisted parsing refuses one-off reply instructions even with matching evidence", () => {
    const out = parseModelMemories(
      JSON.stringify({
        memories: [
          {
            kind: "preference",
            text: "You prefer the assistant to reply with exactly 'compact'",
            evidence: "Reply with exactly compact",
          },
          {
            kind: "episode",
            text: "You asked the assistant to reply with exactly 'crisp'",
            evidence: "reply with exactly crisp",
          },
          {
            kind: "fact",
            text: "You said this is a test",
            evidence: "this is a test",
          },
        ],
      }),
      "User: Reply with exactly compact. Before that: reply with exactly crisp. Also this is a test.",
    );
    expect(out).toEqual([]);
  });

  test("the extraction prompt forbids one-off reply instructions and tests", () => {
    const messages = buildMemoryExtractionMessages({ userText: "x", assistantText: "y" });
    expect(messages[1]?.content).toContain("reply with exactly");
    expect(messages[1]?.content).toContain("test messages");
  });
});
