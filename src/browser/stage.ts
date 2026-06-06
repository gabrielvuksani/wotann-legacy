/**
 * The Stage perception stream - the structured "what the agent is looking at and doing"
 * that a watching client (the iOS Work Stage) re-renders. It is NOT a screenshot or a video:
 * it is a projection over the same accessibility-tree perception the model already reads
 * (`perception.formatAxTree`), so it costs nothing extra and is sharper than the real page on
 * a phone. Pure: a page view + an action in, a `StageFrame` out. The driver streams each frame
 * over the `stage` event (telemetry, not persisted - it is regenerable).
 */

/** One element of the re-rendered page: its accessibility role + name + nesting depth. */
export interface StageElement {
  readonly role: string;
  readonly name: string;
  readonly depth: number;
  /** True for the element the agent is acting on this frame (the cursor's target). */
  readonly target?: boolean;
}

/** What the agent is doing this frame. `intent` is the plain-language line a human reads. */
export interface StageAction {
  readonly verb: string; // machine: read | click | type | press | scroll | back | undo
  readonly intent: string; // human: 'Clicking "Sign in"'
  readonly target?: { readonly role: string; readonly name: string };
}

/** A single frame of the Stage: the page the agent perceives + the action it is taking on it. */
export interface StageFrame {
  readonly url: string;
  readonly title: string;
  readonly verb: string;
  readonly intent: string;
  readonly elements: readonly StageElement[];
  readonly target?: { readonly role: string; readonly name: string };
}

/** The minimal page view a frame is built from (a subset of the browser's `PageView`). */
export interface StagePage {
  readonly url: string;
  readonly title: string;
  readonly snapshot: string; // the `formatAxTree` outline
}

/**
 * Parse a `formatAxTree` outline back into structured elements. The outline format is
 * `"  ".repeat(depth) + "- " + role + (name ? ` "name"` : "")`, plus `[iframe N]` markers and a
 * trailing truncation note - both of which are skipped. Pure: text in, elements out.
 */
export function parseOutline(outline: string): readonly StageElement[] {
  const elements: StageElement[] = [];
  for (const raw of outline.split("\n")) {
    const indent = /^(\s*)- (.+)$/.exec(raw);
    if (indent === null) continue;
    const body = indent[2] ?? "";
    if (body.startsWith("[iframe") || body.startsWith("...")) continue; // frame marker / truncation
    const parsed = /^(\S+)(?: "(.*)")?$/.exec(body);
    if (parsed === null) continue;
    elements.push({
      role: parsed[1] ?? "",
      name: parsed[2] ?? "",
      depth: Math.floor((indent[1]?.length ?? 0) / 2),
    });
  }
  return elements;
}

/**
 * Project a page view + an action into a `StageFrame`. The element matching the action's
 * target (by role + name, case-insensitive, the same match `findTarget` uses) is flagged so the
 * watching client can place the cursor on it. Pure.
 */
export function toStageFrame(page: StagePage, action: StageAction): StageFrame {
  const tgt = action.target;
  const elements = parseOutline(page.snapshot).map((el) =>
    tgt !== undefined &&
    el.role.toLowerCase() === tgt.role.toLowerCase() &&
    el.name.toLowerCase() === tgt.name.toLowerCase()
      ? { ...el, target: true }
      : el,
  );
  return {
    url: page.url,
    title: page.title,
    verb: action.verb,
    intent: action.intent,
    elements,
    ...(tgt !== undefined ? { target: tgt } : {}),
  };
}
