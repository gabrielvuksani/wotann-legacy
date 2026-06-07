import { describe, expect, test } from "bun:test";

import { selectAllKeyEvents, selectAllModifier } from "./typing";

describe("browser/typing select all", () => {
  test("uses Command on macOS and Ctrl elsewhere", () => {
    expect(selectAllModifier("darwin")).toBe(4);
    expect(selectAllModifier("linux")).toBe(2);
    expect(selectAllModifier("win32")).toBe(2);
  });

  test("builds the CDP key events for select all", () => {
    expect(selectAllKeyEvents("darwin")).toEqual([
      { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 4 },
      { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 4 },
    ]);
  });
});
