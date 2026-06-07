export interface BrowserTypeOptions {
  readonly replace?: boolean;
}

export interface SelectAllKeyEvent {
  readonly type: "keyDown" | "keyUp";
  readonly key: "a";
  readonly code: "KeyA";
  readonly windowsVirtualKeyCode: 65;
  readonly nativeVirtualKeyCode: 65;
  readonly modifiers: number;
}

type Platform = typeof process.platform;

// CDP Input.dispatchKeyEvent modifier bits: Alt=1, Ctrl=2, Meta/Command=4, Shift=8.
export function selectAllModifier(platform: Platform = process.platform): number {
  return platform === "darwin" ? 4 : 2;
}

export function selectAllKeyEvents(platform: Platform = process.platform): readonly SelectAllKeyEvent[] {
  const modifiers = selectAllModifier(platform);
  return [
    { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers },
    { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers },
  ];
}
