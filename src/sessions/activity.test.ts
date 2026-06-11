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
  ev(7, "tool_call", { id: "m", name: "files_move", arguments: { from: "note.md", to: "archive/note.md" } }),
  ev(8, "tool_result", { id: "m", ok: true, content: "Moved note.md", data: null }),
  ev(9, "tool_call", { id: "c", name: "browse_click", arguments: { role: "button", name: "Sign in" } }),
  ev(10, "tool_result", { id: "c", ok: false, content: 'could not find a button named "Sign in" on the page', data: null }),
  ev(11, "memory_captured", { id: "m1", kind: "profile", text: "your name is Gabriel" }),
  ev(12, "assistant_message", { text: "Done." }),
];

describe("sessions/activity formatActivity", () => {
  const out = formatActivity(SESSION);

  test("shows the user's request for context", () => {
    expect(out).toContain("you: read the bun page");
  });

  test("renders each action in plain past tense with its outcome", () => {
    expect(out).toContain("read https://en.wikipedia.org/wiki/Bun - ok");
    expect(out).toContain("wrote note.md - ok");
    expect(out).toContain("moved note.md to archive/note.md - ok");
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

  test("shows memories the agent used for context", () => {
    const withRecall = formatActivity([
      ev(1, "user_message", { text: "what do you know about me?" }),
      ev(2, "memory_recalled", { totalCount: 2, memories: [{ text: "your name is Gabriel" }] }),
    ]);
    expect(withRecall).toContain("used 2 remembered details");
  });

  test("ends with a one-line summary tally", () => {
    expect(out).toContain("Summary:");
    expect(out).toContain("2 file change(s)");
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
      filesChanged: 2,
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

  test("audits multi-field browser form fills as web actions", () => {
    const evs = [
      ev(1, "tool_call", {
        id: "f",
        name: "browse_fill_form",
        arguments: {
          fields: [
            { role: "textbox", name: "First name", text: "Ada" },
            { role: "textbox", name: "Last name", text: "Lovelace" },
          ],
        },
      }),
      ev(2, "tool_result", { id: "f", ok: true, content: "Filled 2 form fields", data: null }),
    ];
    const out = formatActivity(evs);
    expect(out).toContain("filled 2 form fields - ok");
    const line = out.split("\n").find((l) => l.includes("filled 2 form fields")) ?? "";
    expect(line.trimStart().startsWith("*")).toBe(true);
    expect(summarizeActivity(evs).webActions).toBe(1);
  });

  test("audits browser file uploads as web actions", () => {
    const evs = [
      ev(1, "tool_call", {
        id: "u",
        name: "browse_upload_file",
        arguments: { role: "button", name: "Resume", paths: ["resume.pdf"] },
      }),
      ev(2, "tool_result", { id: "u", ok: true, content: "Attached 1 file", data: null }),
    ];
    const out = formatActivity(evs);
    expect(out).toContain("uploaded 1 browser file - ok");
    const line = out.split("\n").find((l) => l.includes("uploaded 1 browser file")) ?? "";
    expect(line.trimStart().startsWith("*")).toBe(true);
    expect(summarizeActivity(evs).webActions).toBe(1);
  });

  test("audits browser file downloads as web actions", () => {
    const evs = [
      ev(1, "tool_call", {
        id: "d",
        name: "browse_download_file",
        arguments: { role: "link", name: "Export", path: "downloads/report.csv" },
      }),
      ev(2, "tool_result", { id: "d", ok: true, content: "Downloaded report.csv", data: null }),
    ];
    const out = formatActivity(evs);
    expect(out).toContain("downloaded browser file to downloads/report.csv - ok");
    const line = out.split("\n").find((l) => l.includes("downloaded browser file")) ?? "";
    expect(line.trimStart().startsWith("*")).toBe(true);
    expect(summarizeActivity(evs).webActions).toBe(1);
  });
});

describe("sessions/activity native-app actions are audited", () => {
  const APP_SESSION: SessionEvent[] = [
    ev(1, "user_message", { text: "remind me to buy milk tomorrow" }),
    ev(2, "tool_call", { id: "r", name: "add_reminder", arguments: { text: "Buy milk", due: "2026-06-06T17:00" } }),
    ev(3, "tool_result", { id: "r", ok: true, content: "Added a reminder: Buy milk", data: null }),
    ev(4, "tool_call", { id: "e", name: "draft_email", arguments: { to: "alex@example.com", subject: "Hi" } }),
    ev(5, "tool_result", { id: "e", ok: true, content: "Opened a draft", data: null }),
    ev(6, "tool_call", { id: "n", name: "show_notification", arguments: { title: "Done" } }),
    ev(7, "tool_result", { id: "n", ok: true, content: "Showed a notification", data: null }),
    ev(8, "tool_call", { id: "mu", name: "music_control", arguments: { action: "pause" } }),
    ev(9, "tool_result", { id: "mu", ok: true, content: "Told Music to pause.", data: null }),
  ];

  test("describes the verbs in plain past tense with their key detail", () => {
    const out = formatActivity(APP_SESSION);
    expect(out).toContain("added a reminder: Buy milk - ok");
    expect(out).toContain("drafted an email to alex@example.com - ok");
    expect(out).toContain("showed a notification: Done - ok");
    expect(out).toContain("controlled Music: pause - ok");
  });

  test("marks them consequential (they write to real personal data) and tallies them", () => {
    const out = formatActivity(APP_SESSION);
    const reminderLine = out.split("\n").find((l) => l.includes("added a reminder")) ?? "";
    expect(reminderLine.trimStart().startsWith("*")).toBe(true);
    expect(summarizeActivity(APP_SESSION).appActions).toBe(4);
    expect(out).toContain("4 app action(s)");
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

describe("sessions/activity deep computer-use is audited", () => {
  const CU_SESSION: SessionEvent[] = [
    ev(1, "user_message", { text: "open Notes and add a line" }),
    ev(2, "tool_call", { id: "l", name: "desktop_list_windows", arguments: { limit: 10 } }),
    ev(3, "tool_result", { id: "l", ok: true, content: "Open Mac apps and windows", data: null }),
    ev(4, "tool_call", { id: "f", name: "desktop_focus_window", arguments: { app: "Notes", title: "Ideas" } }),
    ev(5, "tool_result", { id: "f", ok: true, content: 'Focused Notes window "Ideas".', data: null }),
    ev(6, "tool_call", { id: "cw", name: "desktop_close_window", arguments: { app: "Notes", title: "Draft" } }),
    ev(7, "tool_result", { id: "cw", ok: true, content: 'Asked Notes window "Draft" to close.', data: null }),
    ev(8, "tool_call", { id: "r", name: "desktop_read", arguments: { app: "Notes" } }),
    ev(9, "tool_result", { id: "r", ok: true, content: "Screen of Notes", data: null }),
    ev(9.1, "tool_call", { id: "lc", name: "desktop_list_controls", arguments: { app: "Notes" } }),
    ev(9.2, "tool_result", { id: "lc", ok: true, content: "Actionable controls in Notes", data: null }),
    ev(10, "tool_call", { id: "w", name: "desktop_wait_for", arguments: { app: "Notes", text: "Body" } }),
    ev(11, "tool_result", { id: "w", ok: true, content: "Found Body", data: null }),
    ev(12, "tool_call", { id: "c", name: "desktop_click", arguments: { role: "AXTextArea", title: "Body" } }),
    ev(13, "tool_result", { id: "c", ok: true, content: "Clicked Body in Notes.", data: null }),
    ev(14, "tool_call", { id: "dc", name: "desktop_double_click_point", arguments: { x: 20, y: 35 } }),
    ev(15, "tool_result", { id: "dc", ok: true, content: "Double-clicked the visual point.", data: null }),
    ev(16, "tool_call", { id: "rc", name: "desktop_right_click_point", arguments: { x: 25, y: 40 } }),
    ev(17, "tool_result", { id: "rc", ok: true, content: "Right-clicked the visual point.", data: null }),
    ev(18, "tool_call", { id: "t", name: "desktop_type", arguments: { text: "a new line" } }),
    ev(19, "tool_result", { id: "t", ok: true, content: "Typed the text.", data: null }),
    ev(20, "tool_call", { id: "sv", name: "desktop_set_value", arguments: { app: "Notes", title: "Body", value: "a new line" } }),
    ev(21, "tool_result", { id: "sv", ok: true, content: "Set Body in Notes.", data: null }),
    ev(22, "tool_call", { id: "ks", name: "desktop_shortcut", arguments: { modifiers: ["command"], key: "f" } }),
    ev(23, "tool_result", { id: "ks", ok: true, content: "Pressed Command-F.", data: null }),
    ev(24, "tool_call", { id: "s", name: "desktop_scroll", arguments: { direction: "down" } }),
    ev(25, "tool_result", { id: "s", ok: true, content: "Scrolled down in Notes.", data: null }),
    ev(26, "tool_call", { id: "x", name: "desktop_execute", arguments: { intent: "Add a checklist item", steps: [{ action: "click", title: "Body" }] } }),
    ev(27, "tool_result", { id: "x", ok: true, content: "Completed desktop plan: Add a checklist item.", data: null }),
    ev(28, "tool_call", { id: "p", name: "clipboard_read", arguments: {} }),
    ev(29, "tool_result", { id: "p", ok: true, content: "secret", data: null }),
    ev(30, "tool_call", { id: "fo", name: "finder_open_selection", arguments: { limit: 1 } }),
    ev(31, "tool_result", { id: "fo", ok: true, content: "Opened 1 selected Finder item.", data: null }),
  ];

  test("describes the screen verbs in plain past tense", () => {
    const out = formatActivity(CU_SESSION);
    expect(out).toContain("listed Mac app windows");
    expect(out).toContain('focused Notes window "Ideas"');
    expect(out).toContain('closed Notes window "Draft"');
    expect(out).toContain("read the screen in Notes");
    expect(out).toContain("listed screen controls in Notes");
    expect(out).toContain('waited for "Body" on screen');
    expect(out).toContain('clicked Body on screen');
    expect(out).toContain("double-clicked point (20, 35) on screen");
    expect(out).toContain("right-clicked point (25, 40) on screen");
    expect(out).toContain("typed on the screen");
    expect(out).toContain("set Body on screen");
    expect(out).toContain("pressed command-f on screen");
    expect(out).toContain("scrolled down on screen");
    expect(out).toContain("ran desktop plan: Add a checklist item");
    expect(out).toContain("read the clipboard");
    expect(out).toContain("opened the Finder selection");
  });

  test("marks the invasive screen + clipboard verbs consequential; a screen read is not", () => {
    const out = formatActivity(CU_SESSION);
    const click = out.split("\n").find((l) => l.includes("clicked Body on screen")) ?? "";
    const doubleClick = out.split("\n").find((l) => l.includes("double-clicked point")) ?? "";
    const rightClick = out.split("\n").find((l) => l.includes("right-clicked point")) ?? "";
    const closeWindow = out.split("\n").find((l) => l.includes("closed Notes")) ?? "";
    const focus = out.split("\n").find((l) => l.includes("focused Notes")) ?? "";
    const plan = out.split("\n").find((l) => l.includes("ran desktop plan")) ?? "";
    const shortcut = out.split("\n").find((l) => l.includes("pressed command-f")) ?? "";
    const scroll = out.split("\n").find((l) => l.includes("scrolled down on screen")) ?? "";
    const read = out.split("\n").find((l) => l.includes("read the screen")) ?? "";
    const controls = out.split("\n").find((l) => l.includes("listed screen controls")) ?? "";
    const clip = out.split("\n").find((l) => l.includes("read the clipboard")) ?? "";
    const finderOpen = out.split("\n").find((l) => l.includes("opened the Finder selection")) ?? "";
    expect(click.trimStart().startsWith("*")).toBe(true);
    expect(doubleClick.trimStart().startsWith("*")).toBe(true);
    expect(rightClick.trimStart().startsWith("*")).toBe(true);
    expect(closeWindow.trimStart().startsWith("*")).toBe(true);
    expect(focus.trimStart().startsWith("*")).toBe(true);
    expect(plan.trimStart().startsWith("*")).toBe(true);
    expect(shortcut.trimStart().startsWith("*")).toBe(true);
    expect(scroll.trimStart().startsWith("*")).toBe(true);
    expect(clip.trimStart().startsWith("*")).toBe(true); // reading the clipboard exposes private data
    expect(finderOpen.trimStart().startsWith("*")).toBe(true);
    expect(read.trimStart().startsWith("*")).toBe(false); // a screen read is perception, not an action
    expect(controls.trimStart().startsWith("*")).toBe(false); // control inventory is perception too
  });

  test("tallies screen actions as machine actions", () => {
    // desktop_focus_window + desktop_close_window + desktop_click + desktop_double_click_point + desktop_right_click_point + desktop_type + desktop_set_value + desktop_shortcut + desktop_scroll + desktop_execute + finder_open_selection are machine actions; desktop_list_windows + desktop_list_controls + desktop_read + desktop_wait_for count as perception.
    const s = summarizeActivity(CU_SESSION);
    expect(s.appActions).toBe(11);
    expect(s.pagesRead).toBe(4);
  });
});
