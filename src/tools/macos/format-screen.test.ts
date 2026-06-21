import { describe, expect, test } from "bun:test";
import { formatScreen } from "./format-screen";

// A sandboxed app (TextEdit, Pages) launches into a system Open/Save dialog hosted in a SEPARATE process,
// so it never shows up in the app's own accessibility elements. The screen read must surface it anyway, or
// the agent reads "no elements", cannot see the real blocker, and flails (the dogfood failure). The global
// Escape key dismisses such a dialog where an app-targeted Accessibility click cannot reach it.

describe("formatScreen blockingDialog surfacing", () => {
  const dialog = {
    kind: "Open",
    note: "A macOS Open dialog is open in front of TextEdit, in a separate system process. Press the Escape key to dismiss it.",
    elements: [
      { role: "AXButton", name: "Cancel", depth: 1 },
      { role: "AXButton", name: "Open", depth: 1 },
      { role: "AXStaticText", name: "ignored non-button", depth: 2 },
    ],
  };

  test("surfaces the dialog even when the app's own element list is empty (the TextEdit-launch case)", () => {
    const out = formatScreen({ ok: true, app: "TextEdit", elements: [], blockingDialog: dialog });
    expect(out).toContain("blocking Open dialog");
    expect(out).toContain("Escape"); // the agent learns the dismiss key
    expect(out).toContain('"Cancel"'); // the real blocker's button is shown
    expect(out).toContain('"Open"');
    expect(out).not.toContain("ignored non-button"); // only buttons are listed, not noise
  });

  test("surfaces the dialog ahead of normal elements when both are present", () => {
    const out = formatScreen({
      ok: true,
      app: "TextEdit",
      elements: [{ role: "AXWindow", name: "Untitled", depth: 0 }],
      blockingDialog: dialog,
    });
    expect(out.indexOf("blocking Open dialog")).toBeLessThan(out.indexOf("Screen of TextEdit"));
    expect(out).toContain("Untitled");
  });

  test("no dialog: output is unchanged (regression guard)", () => {
    const out = formatScreen({ ok: true, app: "Safari", elements: [{ role: "AXButton", name: "Reload", depth: 1 }] });
    expect(out).not.toContain("blocking");
    expect(out).toBe('Screen of Safari:\n  AXButton "Reload"');
  });

  test("no dialog and no elements: the plain empty message, no dialog noise", () => {
    const out = formatScreen({ ok: true, app: "Safari", elements: [] });
    expect(out).toBe("No readable elements in Safari.");
  });
});
