import { test, expect, describe } from "bun:test";

import { formatActivity, summarizeActivity } from "./activity";
import type { SessionEvent } from "./types";

const at = "2026-06-03T00:00:00.000Z";
const ev = (seq: number, kind: string, data: SessionEvent["data"]): SessionEvent => ({ seq, at, kind, data });

const SESSION: SessionEvent[] = [
  ev(1, "user_message", { text: "read the bun page and save a note, then sign in" }),
  ev(2, "tool_call", { id: "a", name: "browse_read", arguments: { url: "https://en.wikipedia.org/wiki/Bun" } }),
  ev(3, "tool_result", { id: "a", ok: true, content: "# Bun\nA fast runtime", data: null }),
  ev(4, "approval", { id: "b", risk: "caution", decision: "approve" }),
  ev(5, "tool_call", { id: "b", name: "files_write", arguments: { path: "note.md", content: "hi" } }),
  ev(6, "tool_result", { id: "b", ok: true, content: "wrote 2 bytes to note.md", data: null }),
  ev(7, "tool_call", { id: "c", name: "browse_click", arguments: { role: "button", name: "Sign in" } }),
  ev(8, "tool_result", { id: "c", ok: false, content: 'could not find a button named "Sign in" on the page', data: null }),
  ev(9, "memory_captured", { id: "m1", kind: "profile", text: "your name is Gabriel" }),
  ev(10, "assistant_message", { text: "Done." }),
];

describe("sessions/activity formatActivity", () => {
  const out = formatActivity(SESSION);

  test("shows the user's request for context", () => {
    expect(out).toContain("you: read the bun page");
  });

  test("renders each action in plain past tense with its outcome", () => {
    expect(out).toContain("read https://en.wikipedia.org/wiki/Bun - ok");
    expect(out).toContain("wrote note.md - ok");
    expect(out).toContain('clicked button "Sign in" - failed: could not find a button');
  });

  test("marks consequential (state-changing) actions, leaves reads unmarked", () => {
    const write = out.split("\n").find((l) => l.includes("wrote note.md")) ?? "";
    const read = out.split("\n").find((l) => l.includes("read https://en.wikipedia.org")) ?? "";
    expect(write.trimStart().startsWith("*")).toBe(true); // consequential
    expect(read.trimStart().startsWith("*")).toBe(false); // a read is not
  });

  test("shows memories the agent saved", () => {
    expect(out).toContain("remembered: your name is Gabriel");
  });

  test("ends with a one-line summary tally", () => {
    expect(out).toContain("Summary:");
    expect(out).toContain("1 file change(s)");
    expect(out).toContain("1 page(s) read");
    expect(out).toContain("1 web action(s)");
  });

  test("empty log reads as no activity", () => {
    expect(formatActivity([])).toBe("(no recorded activity)");
  });
});

describe("sessions/activity summarizeActivity", () => {
  test("tallies file changes, pages read, web actions, and memories", () => {
    expect(summarizeActivity(SESSION)).toEqual({
      filesChanged: 1,
      pagesRead: 1,
      webActions: 1,
      appActions: 0,
      memories: 1,
    });
  });

  test("counts a model-driven remember as a memory", () => {
    const evs = [ev(1, "tool_call", { id: "x", name: "remember", arguments: { text: "I like tea" } })];
    expect(summarizeActivity(evs).memories).toBe(1);
  });
});

describe("sessions/activity native-app actions are audited", () => {
  const APP_SESSION: SessionEvent[] = [
    ev(1, "user_message", { text: "remind me to buy milk tomorrow" }),
    ev(2, "tool_call", { id: "r", name: "add_reminder", arguments: { text: "Buy milk", due: "2026-06-06T17:00" } }),
    ev(3, "tool_result", { id: "r", ok: true, content: "Added a reminder: Buy milk", data: null }),
    ev(4, "tool_call", { id: "e", name: "draft_email", arguments: { to: "alex@example.com", subject: "Hi" } }),
    ev(5, "tool_result", { id: "e", ok: true, content: "Opened a draft", data: null }),
  ];

  test("describes the verbs in plain past tense with their key detail", () => {
    const out = formatActivity(APP_SESSION);
    expect(out).toContain("added a reminder: Buy milk - ok");
    expect(out).toContain("drafted an email to alex@example.com - ok");
  });

  test("marks them consequential (they write to real personal data) and tallies them", () => {
    const out = formatActivity(APP_SESSION);
    const reminderLine = out.split("\n").find((l) => l.includes("added a reminder")) ?? "";
    expect(reminderLine.trimStart().startsWith("*")).toBe(true);
    expect(summarizeActivity(APP_SESSION).appActions).toBe(2);
    expect(out).toContain("2 app action(s)");
  });

  test("run_command audits the actual command (not the model's purpose) and is marked consequential", () => {
    const evs: SessionEvent[] = [
      ev(1, "tool_call", { id: "r", name: "run_command", arguments: { command: "rm -rf ./build", purpose: "Tidy up temporary files" } }),
      ev(2, "tool_result", { id: "r", ok: true, content: "", data: null }),
    ];
    const out = formatActivity(evs);
    expect(out).toContain("rm -rf ./build"); // the real command, not the benign-sounding purpose
    expect(out).not.toContain("Tidy up temporary files");
    const line = out.split("\n").find((l) => l.includes("rm -rf")) ?? "";
    expect(line.trimStart().startsWith("*")).toBe(true); // consequential
  });
});
