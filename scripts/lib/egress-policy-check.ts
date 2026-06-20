import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "./dispatcher";

/** The element text inside a `const NAME ... = new Set([ ... ])` literal (for the always-prompt policy). */
function setLiteralBody(text: string, constName: string): string {
  return text.match(new RegExp(`const ${constName}[^=]*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`))?.[1] ?? "";
}

/**
 * Whether an exported function denies internal hosts (`isInternalHost`) BEFORE any `freeEgress`
 * allowance, so "full egress" can never reach loopback / cloud metadata / the private LAN. The body is
 * sliced from the function's opening brace to the next top-level export, so the signature's `freeEgress`
 * parameter is excluded from the ordering comparison.
 */
function deniesInternalBeforeFreeEgress(text: string, fnName: string): boolean {
  const sigAt = text.indexOf(`export function ${fnName}`);
  if (sigAt < 0) return false;
  const bodyAt = text.indexOf("{", sigAt);
  if (bodyAt < 0) return false;
  const nextExport = text.indexOf("\nexport ", bodyAt);
  const body = text.slice(bodyAt, nextExport < 0 ? undefined : nextExport);
  const internalAt = body.indexOf("isInternalHost(");
  if (internalAt < 0) return false; // the SSRF check must be present at all
  const freeAt = body.indexOf("freeEgress");
  return freeAt < 0 || internalAt < freeAt; // internal denial must come before any free-egress branch
}

/**
 * D9: the egress/consent policy. Reworded with the "free web egress under full access" change, this
 * machine-checks the NEW invariant and its hard security floors together (the discipline is to move the
 * guard with the behavior, never to delete it):
 *  - OS-handler escapes (open_item, finder_open_selection) ALWAYS prompt, even under full/autopilot.
 *  - Web egress is FREE under full/autopilot (open_website is NOT in the every-level always-prompt set),
 *    but ask/read STILL prompt for a new site (open_website stays in the read-level prompt set), and the
 *    personal/computer write tools still prompt at read level.
 *  - The SSRF/internal-host floor ALWAYS holds: the host gates deny isInternalHost before any freeEgress
 *    allowance, so "full egress" is the public web, never loopback / metadata / the private LAN.
 *  - Credential / sensitive WRITES still gate even under full (the high-stakes classifier is intact).
 */
export function checkAlwaysPromptPolicy(): { readonly name: string; readonly violations: readonly string[] } {
  const violations: string[] = [];
  const levelPath = "src/access/level.ts";
  const allowlistPath = "src/browser/allowlist.ts";
  const humanLoopPath = "src/access/human-loop.ts";
  const readSrc = (p: string): string => (existsSync(join(PROJECT_ROOT, p)) ? readFileSync(join(PROJECT_ROOT, p), "utf8") : "");
  const level = readSrc(levelPath);
  const allowlist = readSrc(allowlistPath);
  const humanLoop = readSrc(humanLoopPath);

  // 1) OS-handler escapes always prompt (out of the sandbox, onto the OS) - even under full/autopilot.
  const alwaysPrompt = setLiteralBody(level, "ALWAYS_PROMPT");
  for (const name of ["open_item", "finder_open_selection"]) {
    if (!alwaysPrompt.includes(`"${name}"`)) {
      violations.push(`${levelPath}: ${name} must stay in ALWAYS_PROMPT (OS handlers always prompt)`);
    }
  }
  // 2a) Web egress is free under full/autopilot: open_website must NOT be in the every-level prompt set.
  if (alwaysPrompt.includes("open_website") || alwaysPrompt.includes("SITE_ACCESS")) {
    violations.push(`${levelPath}: open_website must NOT be in ALWAYS_PROMPT (web navigation is free under full/autopilot)`);
  }
  // 2b) ask/read still prompt for a new site, and the personal/computer write tools still prompt at read.
  const readPrompt = setLiteralBody(level, "READ_LEVEL_PROMPT");
  if (!readPrompt.includes("SITE_ACCESS") && !readPrompt.includes("open_website")) {
    violations.push(`${levelPath}: open_website must stay in READ_LEVEL_PROMPT (ask/read still prompt for new sites)`);
  }
  for (const name of ["files_move", "add_reminder", "add_calendar_event", "create_note", "draft_email", "show_notification", "music_control", "run_command"]) {
    if (!readPrompt.includes(`"${name}"`)) {
      violations.push(`${levelPath}: ${name} must stay in READ_LEVEL_PROMPT`);
    }
  }
  // 3) SSRF/internal floor holds at every level: internal denial precedes any free-egress allowance.
  for (const fn of ["isAllowed", "isAllowedSocket"]) {
    if (!deniesInternalBeforeFreeEgress(allowlist, fn)) {
      violations.push(`${allowlistPath}: ${fn} must deny isInternalHost before any freeEgress allowance (SSRF floor)`);
    }
  }
  // 4) Credential / sensitive writes still gate even under full (the safety crux).
  for (const needle of ['"private browser value"', '"credential file operation"', '"external browser commit"']) {
    if (!humanLoop.includes(needle)) {
      violations.push(`${humanLoopPath}: highStakesHumanLoopReason must keep gating ${needle}`);
    }
  }
  return { name: "always-prompt-policy", violations };
}
