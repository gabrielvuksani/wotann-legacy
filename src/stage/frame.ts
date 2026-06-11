/**
 * Stage frame types - the structured "what the agent is looking at and doing" that a watching client
 * (the iOS Work Stage) re-renders. NOT a screenshot or a video: a projection over the same accessibility
 * perception the model already reads, on the browser AND on the desktop, so it costs nothing extra and is
 * sharper than a real screen on a phone. Pure types + builders, no I/O. The driver streams each frame over
 * the `stage` event (telemetry, regenerable, never persisted). Shared by the browser (`browser/stage.ts`)
 * and desktop computer-use (`tools/macos/computer-use.ts`) so a watcher renders both the same way.
 */

/** One element of the re-rendered surface: its accessibility role + name + nesting depth. */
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
  /** Optional pixel point for visual actions that target an image/screen coordinate instead of a row. */
  readonly cursor?: StageCursorPoint;
}

/** A cursor point in a known coordinate space, normalized by clients for the watch surface. */
export interface StageCursorPoint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly space: "screenshot" | "screen";
  readonly label?: string;
}

/** A bounded browser-egress safety receipt for the live Stage chrome. */
export interface StageBlockedHost {
  readonly host: string;
  readonly count: number;
  readonly reason?: string;
}

/** A single frame of the Stage: the surface the agent perceives + the action it is taking on it. */
export interface StageFrame {
  readonly url: string; // a web url for the browser; the app name for desktop computer-use
  readonly title: string;
  readonly verb: string;
  readonly intent: string;
  readonly elements: readonly StageElement[];
  readonly target?: { readonly role: string; readonly name: string };
  readonly cursor?: StageCursorPoint;
  readonly blockedHosts?: readonly StageBlockedHost[];
}

/** A desktop element as the computer-use sidecar reports it (role + name + nesting depth). */
export interface DesktopElement {
  readonly role: string;
  readonly name: string;
  readonly depth: number;
}

/**
 * Build a Stage frame for a DESKTOP computer-use action from the sidecar's already-structured elements
 * (no outline to parse, unlike the browser). The element matching the action's target by role + name,
 * case-insensitively, is flagged so the watching client places the cursor on it. `app` becomes the url +
 * title so the Work Stage shows which app the agent is operating. Pure: elements + action in, a frame out.
 */
export function desktopStageFrame(
  app: string,
  elements: readonly DesktopElement[],
  action: StageAction,
): StageFrame {
  const tgt = action.target;
  const staged: StageElement[] = elements.map((el) => {
    const base = { role: el.role, name: el.name, depth: el.depth };
    const isTarget =
      tgt !== undefined &&
      el.role.toLowerCase() === tgt.role.toLowerCase() &&
      el.name.toLowerCase() === tgt.name.toLowerCase();
    return isTarget ? { ...base, target: true } : base;
  });
  return {
    url: app,
    title: app,
    verb: action.verb,
    intent: action.intent,
    elements: staged,
    ...(tgt !== undefined ? { target: tgt } : {}),
    ...(action.cursor !== undefined ? { cursor: action.cursor } : {}),
  };
}
