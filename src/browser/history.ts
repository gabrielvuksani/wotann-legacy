import { readdir } from "node:fs/promises";

import type { Json } from "../shared/json";
import { describeAction } from "../sessions/activity";
import { deriveFromSession } from "../sessions/derived";
import { eventText } from "../sessions/payload";
import type { SessionEvent } from "../sessions/types";

const FILE_SUFFIX = ".session.jsonl";
const MAX_TEXT = 120;

const BROWSER_TOOLS: ReadonlySet<string> = new Set([
  "browse_read",
  "browse_get_text",
  "browse_find_text",
  "browse_wait_for",
  "browse_extract",
  "browse_tabs",
  "browse_switch_tab",
  "browse_blocked_requests",
  "browse_screenshot",
  "browse_hover",
  "browse_click",
  "browse_type",
  "browse_select",
  "browse_upload_file",
  "browse_download_file",
  "browse_fill_form",
  "browse_execute",
  "browse_press",
  "browse_scroll",
  "browse_back",
  "browse_undo",
]);

const BROWSER_ACTIONS: ReadonlySet<string> = new Set([
  "browse_hover",
  "browse_click",
  "browse_type",
  "browse_select",
  "browse_upload_file",
  "browse_download_file",
  "browse_fill_form",
  "browse_execute",
  "browse_press",
  "browse_scroll",
  "browse_back",
  "browse_undo",
]);

export interface BrowserHistoryEntry {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly at: string;
  readonly seq: number;
  readonly toolName: string;
  readonly kind: "read" | "action";
  readonly summary: string;
  readonly ok: boolean | null;
  readonly url: string | null;
  readonly pageState: string | null;
  readonly verified: boolean | null;
  readonly stepCount: number;
  readonly okStepCount: number;
  readonly rollbackAttempted: boolean;
  readonly rollbackOk: boolean | null;
  readonly receipt: Json | null;
}

export type BrowserHistoryKindFilter = "all" | "read" | "action";
export type BrowserHistoryRollbackFilter = "attempted" | "ok" | "failed" | "none";

export interface BrowserHistoryFilters {
  readonly kind?: BrowserHistoryKindFilter;
  readonly host?: string;
  readonly query?: string;
  readonly ok?: boolean;
  readonly verified?: boolean;
  readonly rollback?: BrowserHistoryRollbackFilter;
}

export interface RecentBrowserHistoryOptions extends BrowserHistoryFilters {
  readonly limit?: number;
}

function rec(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function arr(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function oneLine(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > MAX_TEXT ? clean.slice(0, MAX_TEXT) : clean;
}

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0]!.toUpperCase() + text.slice(1);
}

function titleOf(events: readonly SessionEvent[]): string {
  for (const event of events) {
    if (event.kind !== "user_message") continue;
    const text = eventText(event.data);
    if (text !== null) return oneLine(text);
  }
  return "";
}

function resultById(events: readonly SessionEvent[]): Map<string, SessionEvent> {
  const out = new Map<string, SessionEvent>();
  for (const event of events) {
    if (event.kind !== "tool_result") continue;
    const id = str(rec(event.data)["id"]);
    if (id !== null) out.set(id, event);
  }
  return out;
}

function browserReceipt(data: Record<string, unknown>): Json | null {
  const steps = arr(data["steps"]);
  if (steps.length === 0) return null;
  const rollback = rec(data["rollback"]);
  return {
    verified: bool(data["verified"]) ?? false,
    url: str(data["url"]),
    pageState: str(data["pageState"]),
    startPageState: str(data["startPageState"]),
    checks: arr(data["checks"]).filter((item): item is string => typeof item === "string").slice(0, 12),
    steps: steps.slice(0, 12).map((raw, index) => {
      const step = rec(raw);
      return {
        index: typeof step["index"] === "number" ? step["index"] : index,
        action: str(step["action"]) ?? "step",
        intent: str(step["intent"]) ?? "",
        beforeUrl: str(step["beforeUrl"]) ?? "",
        beforePageState: str(step["beforePageState"]) ?? "",
        afterUrl: str(step["afterUrl"]),
        afterPageState: str(step["afterPageState"]),
        ok: bool(step["ok"]) ?? false,
        error: str(step["error"]),
      };
    }),
    rollback: {
      attempted: bool(rollback["attempted"]) ?? false,
      actionCount: typeof rollback["actionCount"] === "number" ? rollback["actionCount"] : 0,
      undoneCount: typeof rollback["undoneCount"] === "number" ? rollback["undoneCount"] : 0,
      ok: bool(rollback["ok"]) ?? false,
      url: str(rollback["url"]),
      pageState: str(rollback["pageState"]),
      error: str(rollback["error"]),
    },
  };
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function browserScreenshotReceipt(data: Record<string, unknown>, args: Record<string, unknown>): Json | null {
  const width = num(data["width"]);
  const height = num(data["height"]);
  if (width === null || height === null) return null;
  const clip = rec(args["clip"]);
  const hasClip = Object.keys(clip).length > 0;
  const previewImageUrl = str(data["previewImageUrl"]);
  return {
    kind: "browser_screenshot",
    url: str(data["url"]),
    title: str(data["title"]),
    pageState: str(data["pageState"]),
    width,
    height,
    cropped: bool(data["cropped"]) ?? hasClip,
    scale: num(data["scale"]) ?? num(args["scale"]) ?? 1,
    previewImageUrl,
    previewWidth: num(data["previewWidth"]),
    previewHeight: num(data["previewHeight"]),
    previewBytes: num(data["previewBytes"]),
    clip: hasClip
      ? {
          x: num(clip["x"]),
          y: num(clip["y"]),
          width: num(clip["width"]),
          height: num(clip["height"]),
        }
      : null,
    imageStored: previewImageUrl !== null,
  };
}

function browserEntry(
  sessionId: string,
  title: string,
  event: SessionEvent,
  result: SessionEvent | undefined,
): BrowserHistoryEntry | null {
  const call = rec(event.data);
  const toolName = str(call["name"]);
  if (toolName === null || !BROWSER_TOOLS.has(toolName)) return null;
  const args = rec(call["arguments"]);
  const resultData = rec(result?.data);
  const data = rec(resultData["data"]);
  let receipt: Json | null = null;
  if (toolName === "browse_execute") receipt = browserReceipt(data);
  if (toolName === "browse_screenshot") receipt = browserScreenshotReceipt(data, args);
  const steps = arr(data["steps"]).map(rec);
  const rollback = rec(data["rollback"]);
  const url = str(data["url"]) ?? str(args["url"]);
  return {
    id: `${sessionId}:${event.seq}`,
    sessionId,
    title,
    at: event.at,
    seq: event.seq,
    toolName,
    kind: BROWSER_ACTIONS.has(toolName) ? "action" : "read",
    summary: capitalize(describeAction(toolName, args)),
    ok: bool(resultData["ok"]),
    url,
    pageState: str(data["pageState"]),
    verified: toolName === "browse_execute" ? bool(data["verified"]) : null,
    stepCount: steps.length,
    okStepCount: steps.filter((step) => step["ok"] === true).length,
    rollbackAttempted: rollback["attempted"] === true,
    rollbackOk: rollback["attempted"] === true ? bool(rollback["ok"]) : null,
    receipt,
  };
}

export function browserHistoryForSession(sessionId: string, events: readonly SessionEvent[]): BrowserHistoryEntry[] {
  const title = titleOf(events);
  const results = resultById(events);
  const entries: BrowserHistoryEntry[] = [];
  for (const event of events) {
    if (event.kind !== "tool_call") continue;
    const id = str(rec(event.data)["id"]);
    const entry = browserEntry(sessionId, title, event, id === null ? undefined : results.get(id));
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

function missing(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "ENOENT";
}

function normalizedFilterText(text: string | undefined): string | null {
  const clean = text?.trim().toLowerCase();
  return clean === undefined || clean.length === 0 ? null : clean;
}

function hostOf(url: string | null): string {
  if (url === null || url.trim().length === 0) return "";
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return url
      .replace(/^https?:\/\//i, "")
      .split("/")[0]
      ?.toLowerCase() ?? "";
  }
}

function receiptSearchText(receipt: Json | null): string {
  if (receipt === null) return "";
  return JSON.stringify(receipt);
}

function matchesBrowserHistoryFilter(entry: BrowserHistoryEntry, filters: BrowserHistoryFilters): boolean {
  if (filters.kind !== undefined && filters.kind !== "all" && entry.kind !== filters.kind) return false;

  const host = normalizedFilterText(filters.host);
  if (host !== null && !hostOf(entry.url).includes(host)) return false;

  const query = normalizedFilterText(filters.query);
  if (query !== null) {
    const haystack = [
      entry.title,
      entry.summary,
      entry.toolName,
      entry.url ?? "",
      entry.pageState ?? "",
      receiptSearchText(entry.receipt),
    ]
      .join("\n")
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }

  if (filters.ok !== undefined && entry.ok !== filters.ok) return false;
  if (filters.verified !== undefined && entry.verified !== filters.verified) return false;

  switch (filters.rollback) {
    case "attempted":
      if (!entry.rollbackAttempted) return false;
      break;
    case "ok":
      if (entry.rollbackOk !== true) return false;
      break;
    case "failed":
      if (!entry.rollbackAttempted || entry.rollbackOk !== false) return false;
      break;
    case "none":
      if (entry.rollbackAttempted) return false;
      break;
    case undefined:
      break;
  }

  return true;
}

export function filterBrowserHistory(
  entries: readonly BrowserHistoryEntry[],
  filters: BrowserHistoryFilters = {},
): BrowserHistoryEntry[] {
  return entries.filter((entry) => matchesBrowserHistoryFilter(entry, filters));
}

function recentOptions(optionsOrLimit: RecentBrowserHistoryOptions | number | undefined): Required<Pick<RecentBrowserHistoryOptions, "limit">> & BrowserHistoryFilters {
  if (typeof optionsOrLimit === "number") return { limit: optionsOrLimit };
  return { ...optionsOrLimit, limit: optionsOrLimit?.limit ?? 80 };
}

export async function recentBrowserHistory(
  dir: string,
  optionsOrLimit: RecentBrowserHistoryOptions | number = 80,
): Promise<BrowserHistoryEntry[]> {
  const options = recentOptions(optionsOrLimit);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if (missing(err)) return [];
    throw err;
  }
  const all: BrowserHistoryEntry[] = [];
  for (const name of names) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const sessionId = name.slice(0, -FILE_SUFFIX.length);
    try {
      // Cached until the log changes; host/text filters run after, on the cached projection.
      all.push(...(await deriveFromSession("browser-history", dir, sessionId, (events) =>
        browserHistoryForSession(sessionId, events),
      )));
    } catch {
      continue;
    }
  }
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.seq - a.seq));
  return filterBrowserHistory(all, options).slice(0, options.limit);
}
