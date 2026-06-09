import { runOsascript } from "./osascript";

export type AutomationPermissionStatus = "allowed" | "not_checked" | "denied" | "timed_out" | "failed";

export interface AutomationPermissionItem {
  readonly id: string;
  readonly name: string;
  readonly status: AutomationPermissionStatus;
  readonly error?: string;
}

export interface AutomationPermissionResult {
  readonly available: boolean;
  readonly trusted: boolean;
  readonly prompted: boolean;
  readonly items: readonly AutomationPermissionItem[];
}

interface AutomationProbe {
  readonly id: string;
  readonly name: string;
  readonly script: string;
}

const AUTOMATION_PROBES: readonly AutomationProbe[] = [
  { id: "finder", name: "Finder", script: `tell application "Finder" to count Finder windows` },
  { id: "reminders", name: "Reminders", script: `tell application "Reminders" to count lists` },
  { id: "calendar", name: "Calendar", script: `tell application "Calendar" to count calendars` },
  { id: "notes", name: "Notes", script: `tell application "Notes" to count folders` },
  { id: "mail", name: "Mail", script: `tell application "Mail" to count accounts` },
  { id: "music", name: "Music", script: `tell application "Music" to player state as string` },
];

const PROMPT_TIMEOUT_MS = 90_000;

/**
 * Prime macOS Automation / Apple Events consent for the built-in app actions Wotann can perform.
 *
 * There is no non-mutating global "request all Automation permissions" API for this daemon process.
 * The safest faithful probe is to run the same fixed osascript path the real tools use, with read-only
 * scripts that only count/query each target app. That may launch the Apple app and show the system TCC
 * prompt, but it does not create reminders, events, notes, messages, or playback changes.
 */
export async function requestAutomationPermission(prompt: boolean): Promise<AutomationPermissionResult> {
  if (process.platform !== "darwin") {
    return { available: false, trusted: false, prompted: false, items: [] };
  }

  if (!prompt) {
    return {
      available: true,
      trusted: false,
      prompted: false,
      items: AUTOMATION_PROBES.map((probe) => ({ id: probe.id, name: probe.name, status: "not_checked" })),
    };
  }

  const items: AutomationPermissionItem[] = [];
  for (const probe of AUTOMATION_PROBES) {
    const result = await runOsascript(probe.script, [], { timeoutMs: PROMPT_TIMEOUT_MS });
    items.push({
      id: probe.id,
      name: probe.name,
      status: statusFromResult(result.error),
      ...(result.ok ? {} : { error: result.error ?? "failed" }),
    });
  }

  return {
    available: true,
    trusted: items.every((item) => item.status === "allowed"),
    prompted: true,
    items,
  };
}

function statusFromResult(error?: string): AutomationPermissionStatus {
  if (!error) return "allowed";
  const normalized = error.toLowerCase();
  if (normalized.includes("timed out")) return "timed_out";
  if (
    normalized.includes("-1743") ||
    normalized.includes("not authorized to send apple events") ||
    normalized.includes("not permitted")
  ) {
    return "denied";
  }
  return "failed";
}
