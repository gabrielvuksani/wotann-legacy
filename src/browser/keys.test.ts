import { test, expect, describe } from "bun:test";

import { keyStroke, SUPPORTED_KEYS } from "./keys";

describe("browser/keys keyStroke", () => {
  test("maps Enter to its CDP fields, including the carriage-return text that submits forms", () => {
    expect(keyStroke("Enter")).toEqual({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  });

  test("is case- and whitespace-insensitive (models say 'Enter', 'enter', ' ENTER ')", () => {
    const a = keyStroke("enter");
    expect(keyStroke("  ENTER  ")).toEqual(a);
    expect(keyStroke("Enter")).toEqual(a);
  });

  test("maps the navigation/edit keys with no inserted text", () => {
    expect(keyStroke("Tab")).toEqual({ key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    expect(keyStroke("Escape")).toEqual({ key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    expect(keyStroke("Backspace")).toEqual({ key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    expect(keyStroke("ArrowDown")).toEqual({ key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
    expect(keyStroke("ArrowUp")).toEqual({ key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 });
  });

  test("returns null for an unknown key (default-deny; the tool reports it)", () => {
    expect(keyStroke("F13")).toBe(null);
    expect(keyStroke("")).toBe(null);
    expect(keyStroke("ctrl+c")).toBe(null);
  });

  test("SUPPORTED_KEYS lists exactly the keys keyStroke resolves", () => {
    expect(SUPPORTED_KEYS).toEqual(["Enter", "Tab", "Escape", "Backspace", "ArrowDown", "ArrowUp"]);
    for (const k of SUPPORTED_KEYS) expect(keyStroke(k)).not.toBe(null);
  });
});
