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
 * D9: the egress/consent policy. Reworded again with the "free routine opens under full access" change
 * (mirroring the earlier free-web-egress change), this machine-checks the NEW invariants and their hard
 * security floors together - the discipline is to move the guard WITH the behavior, never to delete it:
 *  - open_item / finder_open_selection STILL prompt under ask and read (they stay in READ_LEVEL_PROMPT).
 *  - Under full/autopilot the one open that still prompts is the containment escape: an open_item whose
 *    target is a web URL (it hands the address to the real default browser, leaving the contained-Chrome
 *    egress allowlist). That exception MUST exist (openEscapesContainmentUnderFull, via targetIsWebUrl),
 *    be scoped to open_item (never open_website / finder_open_selection), and be wired into approverFor's
 *    full path. Launching apps and opening files/folders auto-approve under full.
 *  - Web egress is FREE under full/autopilot (open_website is not force-prompted at full), but ask/read
 *    STILL prompt for a new site (open_website stays in READ_LEVEL_PROMPT), and the personal/computer
 *    write tools still prompt at read level.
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
  const readPrompt = setLiteralBody(level, "READ_LEVEL_PROMPT");

  // 1) OS-handler opens still prompt under ask and read (they stay in the read-level prompt set).
  for (const name of ["open_item", "finder_open_selection"]) {
    if (!readPrompt.includes(`"${name}"`)) {
      violations.push(`${levelPath}: ${name} must stay in READ_LEVEL_PROMPT (ask/read still prompt to open)`);
    }
  }
  // 2) The URL containment escape exists, detects the URL via targetIsWebUrl, is scoped to open_item
  //    (never open_website / finder_open_selection), and is wired into approverFor's full/autopilot path.
  const predicate = level.match(/function openEscapesContainmentUnderFull\([^)]*\)\s*:\s*boolean\s*\{([\s\S]*?)\}/)?.[1] ?? "";
  if (predicate === "") {
    violations.push(`${levelPath}: openEscapesContainmentUnderFull(call) must exist (the URL containment escape)`);
  } else {
    if (!predicate.includes("targetIsWebUrl")) {
      violations.push(`${levelPath}: openEscapesContainmentUnderFull must detect a URL target via targetIsWebUrl`);
    }
    if (!predicate.includes('"open_item"')) {
      violations.push(`${levelPath}: openEscapesContainmentUnderFull must be scoped to open_item`);
    }
    if (predicate.includes("open_website") || predicate.includes("finder_open_selection")) {
      violations.push(`${levelPath}: openEscapesContainmentUnderFull must NOT gate open_website or finder_open_selection (routine/free under full)`);
    }
  }
  const approverAt = level.indexOf("export function approverFor");
  const approverEnd = level.indexOf("export function renderAccessNote");
  const approverSrc = approverAt >= 0 && approverEnd > approverAt ? level.slice(approverAt, approverEnd) : "";
  if (!approverSrc.includes("openEscapesContainmentUnderFull(")) {
    violations.push(`${levelPath}: approverFor's full/autopilot path must route the URL escape through openEscapesContainmentUnderFull`);
  }
  // 3) ask/read still prompt for a new site, and the personal/computer write tools still prompt at read.
  if (!readPrompt.includes("SITE_ACCESS") && !readPrompt.includes("open_website")) {
    violations.push(`${levelPath}: open_website must stay in READ_LEVEL_PROMPT (ask/read still prompt for new sites)`);
  }
  for (const name of ["files_move", "add_reminder", "add_calendar_event", "create_note", "draft_email", "show_notification", "music_control", "run_command"]) {
    if (!readPrompt.includes(`"${name}"`)) {
      violations.push(`${levelPath}: ${name} must stay in READ_LEVEL_PROMPT`);
    }
  }
  // 4) SSRF/internal floor holds at every level: internal denial precedes any free-egress allowance.
  for (const fn of ["isAllowed", "isAllowedSocket"]) {
    if (!deniesInternalBeforeFreeEgress(allowlist, fn)) {
      violations.push(`${allowlistPath}: ${fn} must deny isInternalHost before any freeEgress allowance (SSRF floor)`);
    }
  }
  // 5) Credential / sensitive writes still gate even under full (the safety crux).
  for (const needle of ['"private browser value"', '"credential file operation"', '"external browser commit"']) {
    if (!humanLoop.includes(needle)) {
      violations.push(`${humanLoopPath}: highStakesHumanLoopReason must keep gating ${needle}`);
    }
  }
  return { name: "always-prompt-policy", violations };
}
