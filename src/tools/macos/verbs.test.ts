import { describe, expect, test } from "bun:test";
import { reminderArgv, addReminder } from "./reminders";
import { calendarArgv, addCalendarEvent } from "./calendar";
import { noteArgv, textToNoteHtml, createNote } from "./notes";
import { mailArgv, draftEmail } from "./mail";
import { notificationArgv, showNotification } from "./notifications";
import { musicArgv, musicControl } from "./music";
import { finderOpenSelection, finderSelection } from "./finder";
import { spotlightSearch } from "./spotlight";
import { macosTools } from "./index";

// These builders are the contract between the daemon and the fixed AppleScript scripts, which read
// their inputs with `item N of argv`. The exact ordering and the empty-slot placeholders MUST match
// the scripts, so they are pinned here. (The scripts themselves are proven by the live dogfood.)

describe("reminderArgv", () => {
  test("no due date: text, notes, then a 0 flag and five zero slots", () => {
    expect(reminderArgv("buy milk", "")).toEqual(["buy milk", "", "0", "0", "0", "0", "0", "0"]);
  });
  test("with a due date: a 1 flag and the five date components", () => {
    expect(reminderArgv("call mom", "her birthday", { year: 2026, month: 6, day: 5, hour: 14, minute: 30 }))
      .toEqual(["call mom", "her birthday", "1", "2026", "6", "5", "14", "30"]);
  });
});

describe("calendarArgv", () => {
  const start = { year: 2026, month: 6, day: 5, hour: 14, minute: 0 };
  test("no end: title, start components, a 0 end-flag, five zero slots, notes, calendar", () => {
    expect(calendarArgv("Dentist", start, undefined, "bring forms", ""))
      .toEqual(["Dentist", "2026", "6", "5", "14", "0", "0", "0", "0", "0", "0", "0", "bring forms", ""]);
  });
  test("with an explicit end and a named calendar", () => {
    const end = { year: 2026, month: 6, day: 5, hour: 15, minute: 0 };
    expect(calendarArgv("Sync", start, end, "", "Work"))
      .toEqual(["Sync", "2026", "6", "5", "14", "0", "1", "2026", "6", "5", "15", "0", "", "Work"]);
  });
});

describe("note rendering", () => {
  test("textToNoteHtml escapes markup and turns newlines into breaks", () => {
    expect(textToNoteHtml("a < b & c\nsecond line")).toBe("a &lt; b &amp; c<br>second line");
  });
  test("noteArgv is title then html body", () => {
    expect(noteArgv("Trip", "ideas")).toEqual(["Trip", "ideas"]);
  });
});

describe("mailArgv", () => {
  test("to, subject, body in order", () => {
    expect(mailArgv("a@b.com", "Lunch?", "Free Friday?")).toEqual(["a@b.com", "Lunch?", "Free Friday?"]);
  });
});

describe("notificationArgv", () => {
  test("title, body, subtitle in order", () => {
    expect(notificationArgv("Done", "Your report is ready", "Wotann")).toEqual(["Done", "Your report is ready", "Wotann"]);
  });
});

describe("musicArgv", () => {
  test("action in the first slot", () => {
    expect(musicArgv("play_pause")).toEqual(["play_pause"]);
  });
});

describe("verb tool specs", () => {
  test("every verb is a caution tool with a stable name", () => {
    expect([addReminder.name, addCalendarEvent.name, createNote.name, draftEmail.name, showNotification.name, musicControl.name])
      .toEqual(["add_reminder", "add_calendar_event", "create_note", "draft_email", "show_notification", "music_control"]);
    for (const t of [addReminder, addCalendarEvent, createNote, draftEmail, showNotification, musicControl]) {
      expect(t.risk).toBe("caution");
    }
  });

  test("add_reminder rejects an unreadable due date without touching the app", async () => {
    const r = await addReminder.invoke({ text: "x", due: "next thursday" }, { root: "/tmp" });
    expect(r.ok).toBe(false);
    expect(r.content.toLowerCase()).toContain("date");
  });

  test("draft_email rejects an address with no @", async () => {
    const r = await draftEmail.invoke({ to: "not-an-email" }, { root: "/tmp" });
    expect(r.ok).toBe(false);
  });

  test("music_control rejects an unknown action at the schema boundary", async () => {
    const r = await musicControl.invoke({ action: "shuffle" }, { root: "/tmp" });
    expect(r.ok).toBe(false);
    expect(r.content).toContain("invalid arguments");
  });
});

describe("macosTools", () => {
  test("offers the verbs plus the rung-3 computer-use tools on macOS, nothing elsewhere", () => {
    const names = macosTools().map((t) => t.name);
    if (process.platform === "darwin") {
      expect(names).toEqual([
        "add_reminder",
        "add_calendar_event",
        "create_note",
        "draft_email",
        "desktop_list_windows",
        "desktop_context",
        "desktop_focus_window",
        "desktop_list_controls",
        "desktop_read",
        "desktop_screenshot",
        "desktop_wait_for",
        "desktop_close_window",
        "desktop_click",
        "desktop_click_point",
        "desktop_double_click_point",
        "desktop_right_click_point",
        "desktop_drag_point",
        "desktop_type",
        "desktop_set_value",
        "desktop_key",
        "desktop_shortcut",
        "desktop_scroll",
        "desktop_execute",
        "clipboard_read",
        "clipboard_write",
        "reveal_in_finder",
        "finder_selection",
        "finder_open_selection",
        "spotlight_search",
        "show_notification",
        "music_control",
      ]);
      // Every computer-use verb asks first (caution), even at Full access - operating the screen never
      // happens silently.
      for (const t of macosTools().filter((t) => t.name.startsWith("desktop_"))) {
        expect(t.risk).toBe("caution");
      }
      expect(macosTools().find((t) => t.name === "finder_selection")).toBe(finderSelection);
      expect(macosTools().find((t) => t.name === "finder_open_selection")).toBe(finderOpenSelection);
      expect(macosTools().find((t) => t.name === "spotlight_search")).toBe(spotlightSearch);
    } else {
      expect(names).toEqual([]);
    }
  });
});
