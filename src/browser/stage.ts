/**
 * The Stage perception stream - the structured "what the agent is looking at and doing"
 * that a watching client (the iOS Work Stage) re-renders. It is NOT a screenshot or a video:
 * it is a projection over the same accessibility-tree perception the model already reads
 * (`perception.formatAxTree`), so it costs nothing extra and is sharper than the real page on
 * a phone. Pure: a page view + an action in, a `StageFrame` out. The driver streams each frame
 * over the `stage` event (telemetry, not persisted - it is regenerable).
 */

// The frame types are shared with desktop computer-use (a watcher renders browser and desktop the same
// way), so they live in `../stage/frame`. This module keeps the browser-specific projection: parsing the
// `formatAxTree` outline into elements and building a frame from a page view.
import type { StageElement, StageAction, StageBlockedHost, StageFrame } from "../stage/frame";
export type { StageElement, StageAction, StageBlockedHost, StageFrame };

/** The minimal page view a frame is built from (a subset of the browser's `PageView`). */
export interface StagePage {
  readonly url: string;
  readonly title: string;
  readonly snapshot: string; // the `formatAxTree` outline
  readonly blockedRequests?: readonly {
    readonly host: string;
    readonly count: number;
    readonly reason?: string;
  }[];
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
  const blockedHosts = stageBlockedHosts(page.blockedRequests ?? []);
  return {
    url: page.url,
    title: page.title,
    verb: action.verb,
    intent: action.intent,
    elements,
    ...(tgt !== undefined ? { target: tgt } : {}),
    ...(action.cursor !== undefined ? { cursor: action.cursor } : {}),
    ...(blockedHosts.length > 0 ? { blockedHosts } : {}),
  };
}

function stageBlockedHosts(blocked: StagePage["blockedRequests"]): readonly StageBlockedHost[] {
  const byHost = new Map<string, { count: number; reason?: string }>();
  for (const item of blocked ?? []) {
    const host = item.host.trim();
    if (host.length === 0) continue;
    const prev = byHost.get(host);
    if (prev === undefined) {
      byHost.set(host, { count: Math.max(1, item.count), ...(item.reason !== undefined ? { reason: item.reason } : {}) });
    } else {
      byHost.set(host, { count: prev.count + Math.max(1, item.count), reason: prev.reason ?? item.reason });
    }
  }
  return [...byHost.entries()]
    .map(([host, value]) => ({ host, count: value.count, ...(value.reason !== undefined ? { reason: value.reason } : {}) }))
    .sort((a, b) => b.count - a.count || reasonWeight(b.reason) - reasonWeight(a.reason) || a.host.localeCompare(b.host))
    .slice(0, 3);
}

function reasonWeight(reason: string | undefined): number {
  if (reason === "internal_target" || reason === "internal_dns") return 2;
  return reason !== undefined ? 1 : 0;
}
