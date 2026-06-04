/**
 * The keys the agent can press, each mapped to the fields CDP's `Input.dispatchKeyEvent`
 * needs. Deliberately a small, curated set (default-deny, like the site allowlist): the
 * everyday verbs - submit a form (`Enter`), move between fields (`Tab`), dismiss
 * (`Escape`), correct (`Backspace`), and walk a menu/autocomplete (`ArrowDown`/`Up`).
 * Pure data + a lookup; no I/O, so it's unit-tested without a browser.
 */
export interface KeyStroke {
  /** DOM key value, e.g. "Enter". */
  readonly key: string;
  /** Physical key code, e.g. "Enter". */
  readonly code: string;
  readonly windowsVirtualKeyCode: number;
  /** The character a keypress inserts, when any - Enter carries "\r", which submits forms. */
  readonly text?: string;
}

const STROKES: readonly KeyStroke[] = [
  { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
];

const BY_NAME: ReadonlyMap<string, KeyStroke> = new Map(STROKES.map((s) => [s.key.toLowerCase(), s]));

/** Resolve a key name (case- and whitespace-insensitive) to its CDP stroke, or null if unknown. */
export function keyStroke(name: string): KeyStroke | null {
  return BY_NAME.get(name.trim().toLowerCase()) ?? null;
}

/** The supported key names, in friendly form - for the tool schema/description and error messages. */
export const SUPPORTED_KEYS: readonly string[] = STROKES.map((s) => s.key);
