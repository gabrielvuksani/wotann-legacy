import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { DISPATCHER_FILE, PROJECT_ROOT, renderDispatcher } from "./dispatcher";
import { GENERATED_STATS_FILE, generatedStats, renderGeneratedStats } from "./generated-stats";
import { unclassifiedToolNames } from "../../src/access/human-loop";
export { checkMacCapabilitiesSurfaceContract } from "./native-contracts";
import { checkMacCapabilitiesSurfaceContract } from "./native-contracts";

const SRC = join(PROJECT_ROOT, "src");
const SCRIPTS = join(PROJECT_ROOT, "scripts");

export interface CheckResult {
  readonly name: string;
  readonly violations: readonly string[];
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested directly)
// ---------------------------------------------------------------------------

export const PROVIDER_NAMES = [
  "openai",
  "anthropic",
  "claude",
  "gpt",
  "gemini",
  "ollama",
  "mistral",
  "llama",
  "cohere",
  "grok",
  "deepseek",
  "qwen",
] as const;

export function countLines(text: string): number {
  return text.split("\n").length;
}

/** Return any banned provider brand names appearing as whole words in the text. */
export function scanProviderNames(text: string): string[] {
  const lower = text.toLowerCase();
  return PROVIDER_NAMES.filter((name) => new RegExp(`\\b${name}\\b`).test(lower));
}

/** Extract the module specifiers of all import/export-from and side-effect imports. */
export function extractImportSpecs(text: string): string[] {
  const specs: string[] = [];
  const fromRe = /(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']/g;
  const sideRe = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;
  for (const m of text.matchAll(fromRe)) if (m[1]) specs.push(m[1]);
  for (const m of text.matchAll(sideRe)) if (m[1]) specs.push(m[1]);
  return specs;
}

function hasObjectSchemaField(text: string, toolName: string, field: string): boolean {
  const nameAt = text.indexOf(`name: "${toolName}"`);
  if (nameAt < 0) return false;
  const schemaAt = text.indexOf("schema: z.object({", nameAt);
  if (schemaAt < 0) return false;
  const closeAt = text.indexOf("}),", schemaAt);
  if (closeAt < 0) return false;
  return text.slice(schemaAt, closeAt).includes(`${field}:`);
}

function indentedBlock(text: string, marker: string): string | null {
  const start = text.indexOf(marker);
  if (start < 0) return null;
  const rest = text.slice(start + marker.length);
  const nextSibling = rest.search(/\n  [A-Za-z0-9][A-Za-z0-9_-]*:\n/);
  return nextSibling < 0 ? rest : rest.slice(0, nextSibling);
}

// ---------------------------------------------------------------------------
// Filesystem helpers
// ---------------------------------------------------------------------------

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile() && p.endsWith(".ts")) out.push(p);
  }
  return out;
}

const rel = (p: string): string => relative(PROJECT_ROOT, p);
const isTest = (p: string): boolean => p.endsWith(".test.ts");
const isGenerated = (p: string): boolean => p.endsWith(".generated.ts");

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** D2: no source file exceeds the line budget. */
export function checkFileSize(maxLines = 800): CheckResult {
  const violations: string[] = [];
  for (const file of [...walk(SRC), ...walk(SCRIPTS)]) {
    const lines = countLines(readFileSync(file, "utf8"));
    if (lines > maxLines) violations.push(`${rel(file)}: ${lines} lines (max ${maxLines})`);
  }
  return { name: "file-size", violations };
}

/** D1: nothing under src/core names a model provider. */
export function checkCorePurity(): CheckResult {
  const violations: string[] = [];
  for (const file of walk(join(SRC, "core"))) {
    if (isTest(file)) continue;
    for (const name of scanProviderNames(readFileSync(file, "utf8"))) {
      violations.push(`${rel(file)} names provider "${name}" - core must be provider-neutral`);
    }
  }
  return { name: "core-purity", violations };
}

const ENTRY_POINTS = [
  "src/index.ts",
  "src/cli/chat.ts",
  "src/cli/remote.ts",
  "src/daemon/main.ts",
  "src/daemon/standalone.ts",
].map((p) => join(PROJECT_ROOT, p));

function resolveImport(importer: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null; // external package
  const base = resolve(dirname(importer), spec);
  for (const candidate of [`${base}.ts`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** D3: every non-entry, non-generated module is imported by a production module. */
export function checkWired(): CheckResult {
  const production = walk(SRC).filter((f) => !isTest(f));
  const imported = new Set<string>();
  for (const file of production) {
    for (const spec of extractImportSpecs(readFileSync(file, "utf8"))) {
      const target = resolveImport(file, spec);
      if (target) imported.add(target);
    }
  }
  const violations: string[] = [];
  for (const file of production) {
    if (isGenerated(file) || ENTRY_POINTS.includes(file)) continue;
    if (!imported.has(file)) violations.push(`${rel(file)} is never imported - wire it or delete it`);
  }
  return { name: "wired-or-deleted", violations };
}

/** D4: the committed generated dispatcher matches a fresh render. */
export function checkDispatcher(): CheckResult {
  const expected = renderDispatcher();
  const actual = existsSync(DISPATCHER_FILE) ? readFileSync(DISPATCHER_FILE, "utf8") : "";
  return {
    name: "dispatcher",
    violations: expected === actual ? [] : ["src/rpc/dispatcher.generated.ts is stale - run `bun run gen`"],
  };
}

/** D5: the committed generated stats manifest matches source reality. */
export function checkGeneratedStats(): CheckResult {
  const expected = renderGeneratedStats();
  const actual = existsSync(GENERATED_STATS_FILE) ? readFileSync(GENERATED_STATS_FILE, "utf8") : "";
  return {
    name: "generated-stats",
    violations: expected === actual ? [] : ["scripts/generated-stats.generated.ts is stale - run `bun run gen`"],
  };
}

/**
 * D6: page-mutating browser tools must be snapshot-versioned. The model should only be able to
 * click/type/press against the exact page state it most recently perceived; otherwise async page
 * changes can turn a correct plan into a wrong action.
 */
export function checkBrowserPageStateContract(): CheckResult {
  const violations: string[] = [];
  const toolsPath = join(SRC, "browser", "tools.ts");
  const executeToolPath = join(SRC, "browser", "execute-tool.ts");
  const selectToolPath = join(SRC, "browser", "select-tool.ts");
  const hoverToolPath = join(SRC, "browser", "hover-tool.ts");
  const formatPath = join(SRC, "browser", "tool-format.ts");
  const tools = [toolsPath, executeToolPath, selectToolPath, hoverToolPath].map((path) => (existsSync(path) ? readFileSync(path, "utf8") : "")).join("\n");
  const format = existsSync(formatPath) ? readFileSync(formatPath, "utf8") : "";
  for (const name of ["browse_hover", "browse_click", "browse_type", "browse_select", "browse_fill_form", "browse_execute", "browse_press"]) {
    if (!hasObjectSchemaField(tools, name, "pageState")) {
      violations.push(`${rel(toolsPath)}: ${name} must require a pageState argument`);
    }
  }
  if (!tools.includes("requireFreshPageState")) {
    violations.push(`${rel(toolsPath)}: browser write tools must validate pageState before acting`);
  }
  if (!format.includes("Page state:")) {
    violations.push(`${rel(formatPath)}: formatted browser pages must expose a Page state token`);
  }
  return { name: "browser-page-state", violations };
}

/** D7: memory recall must sanitize arbitrary text before passing it to FTS5 MATCH. */
export function checkMemoryFtsSafety(): CheckResult {
  const violations: string[] = [];
  const path = "src/memory/store.ts";
  const full = join(PROJECT_ROOT, path);
  const text = existsSync(full) ? readFileSync(full, "utf8") : "";
  if (!text.includes("export function toMatchQuery(raw: string): string | null")) {
    violations.push(`${path}: expose one sanitizer for arbitrary FTS5 MATCH input`);
  }
  if (!text.includes("meaningfulTokens(raw)") || !text.includes("match(/[a-z0-9]+/g)")) {
    violations.push(`${path}: FTS5 search terms must come from alphanumeric tokens, not raw query syntax`);
  }
  if (!text.includes("WHERE memories_fts MATCH ?")) {
    violations.push(`${path}: FTS5 MATCH must remain parameterized`);
  }
  // The MATCH statement may only run under a sanitized non-null query; the semantic word-vector
  // pass is allowed to proceed without one, but a query with neither signal must return early.
  if (
    !text.includes("const match = toMatchQuery(query)") ||
    !text.includes("if (match === null && queryWordVectors.length === 0) return []") ||
    !text.includes("if (match !== null) {")
  ) {
    violations.push(`${path}: search() must sanitize and skip empty/punctuation-only queries before MATCH`);
  }
  return { name: "memory-fts-safety", violations };
}

/** D8: a corrupt persona override must never crash startup or a turn. */
export function checkPersonaFallback(): CheckResult {
  const violations: string[] = [];
  const path = "src/persona/load.ts";
  const full = join(PROJECT_ROOT, path);
  const text = existsSync(full) ? readFileSync(full, "utf8") : "";
  if (!text.includes("readFileSync(path") || !text.includes("catch")) {
    violations.push(`${path}: persona file reads must catch filesystem errors and fall back`);
  }
  if (!text.includes("JSON.parse(raw)") || !text.includes("safeParse(parsed)")) {
    violations.push(`${path}: persona overrides must be parsed and schema-validated before merge`);
  }
  const fallbackCount = (text.match(/return DEFAULT_PERSONA/g) ?? []).length;
  if (fallbackCount < 3) {
    violations.push(`${path}: missing/malformed/wrong-shaped persona overrides must return DEFAULT_PERSONA`);
  }
  return { name: "persona-fallback", violations };
}

/**
 * D9: personal/computer actions that cross out of the sandbox stay in the access policy's
 * always-prompt set. This keeps newly-added native powers from quietly becoming auto-run at ask/read.
 */
export function checkAlwaysPromptPolicy(): CheckResult {
  const violations: string[] = [];
  const required = [
    "open_item",
    "finder_open_selection",
    "files_move",
    "add_reminder",
    "add_calendar_event",
    "create_note",
    "draft_email",
    "show_notification",
    "music_control",
    "run_command",
  ];
  const path = "src/access/level.ts";
  const full = join(PROJECT_ROOT, path);
  const text = existsSync(full) ? readFileSync(full, "utf8") : "";
  for (const name of required) {
    if (!text.includes(`"${name}"`)) violations.push(`${path}: ${name} must be in ALWAYS_PROMPT`);
  }
  return { name: "always-prompt-policy", violations };
}

/**
 * D10: every persisted RPC method must be wired into the generated dispatcher. This catches the
 * common "new method file, forgot gen" failure before a UI ships a dead call.
 */
export function checkRpcMethodWiring(): CheckResult {
  const violations: string[] = [];
  const methodsDir = join(SRC, "rpc", "methods");
  const dispatcher = existsSync(DISPATCHER_FILE) ? readFileSync(DISPATCHER_FILE, "utf8") : "";
  for (const file of readdirSync(methodsDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort()) {
    const methodName = file.replace(/\.ts$/, "");
    if (!dispatcher.includes(`./methods/${methodName}`)) {
      violations.push(`src/rpc/methods/${file} is not imported by src/rpc/dispatcher.generated.ts`);
    }
  }
  return { name: "rpc-method-wiring", violations };
}

interface RequiredChecksContract {
  readonly branch?: unknown;
  readonly workflow?: unknown;
  readonly requiredStatusChecks?: unknown;
  readonly adminEnforcement?: unknown;
}

function parseRequiredChecksContract(text: string): RequiredChecksContract | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" ? parsed as RequiredChecksContract : null;
  } catch {
    return null;
  }
}

/**
 * D11: the branch-protection contract must name a stable CI job that actually runs the whole immune
 * system and checks committed generated files. GitHub's protection setting is remote state; this keeps
 * the repo-side required-check contract reviewable and testable.
 */
export function checkCiRequiredChecks(): CheckResult {
  const violations: string[] = [];
  const contractPath = ".github/required-checks.json";
  const workflowPath = ".github/workflows/ci.yml";
  const contractFull = join(PROJECT_ROOT, contractPath);
  const workflowFull = join(PROJECT_ROOT, workflowPath);
  const contractText = existsSync(contractFull) ? readFileSync(contractFull, "utf8") : "";
  const workflow = existsSync(workflowFull) ? readFileSync(workflowFull, "utf8") : "";
  const contract = parseRequiredChecksContract(contractText);

  if (contract === null) {
    violations.push(`${contractPath}: missing or invalid JSON`);
  }
  const required = Array.isArray(contract?.requiredStatusChecks) ? contract.requiredStatusChecks.filter((v): v is string => typeof v === "string") : [];
  if (contract?.branch !== "main") violations.push(`${contractPath}: branch must be "main"`);
  if (contract?.workflow !== "CI") violations.push(`${contractPath}: workflow must be "CI"`);
  if (!required.includes("verify")) violations.push(`${contractPath}: requiredStatusChecks must include "verify"`);
  if (!workflow.includes("  verify:")) violations.push(`${workflowPath}: missing stable "verify" job`);
  if (!workflow.includes("bun install --frozen-lockfile")) violations.push(`${workflowPath}: CI must install with the frozen lockfile`);
  if (!workflow.includes("bun run gen")) violations.push(`${workflowPath}: CI must regenerate committed files before diffing`);
  if (!workflow.includes("src/rpc/dispatcher.generated.ts scripts/generated-stats.generated.ts")) {
    violations.push(`${workflowPath}: CI must fail on stale dispatcher or generated stats`);
  }
  for (const command of ["bun run typecheck", "bun run check", "bun test"]) {
    if (!workflow.includes(command)) violations.push(`${workflowPath}: missing ${command}`);
  }

  return { name: "ci-required-checks", violations };
}

/** D12: every tool must have an explicit human-loop/write-safety class. */
export function checkHumanLoopPolicy(): CheckResult {
  const missing = unclassifiedToolNames(generatedStats().tools);
  return {
    name: "human-loop-policy",
    violations: missing.map((name) => `src/access/human-loop.ts: classify tool ${name}`),
  };
}

/**
 * D13: the iOS Live Activity must stay embedded in the app with the same extension identity the app
 * requests at runtime. If this regresses, Simulator/WidgetKit reports descriptor failures only after
 * install, which is too late and too easy to confuse with stale build products.
 */
export function checkIosLiveActivityContract(): CheckResult {
  const violations: string[] = [];
  const projectPath = "apps/ios/project.yml";
  const projectFull = join(PROJECT_ROOT, projectPath);
  const project = existsSync(projectFull) ? readFileSync(projectFull, "utf8") : "";
  const appTarget = indentedBlock(project, "  Wotann:\n");
  const liveTarget = indentedBlock(project, "  WotannLiveActivity:\n");
  const widgetPath = "apps/ios/LiveActivityExtension/WotannLiveActivity.swift";
  const widgetFull = join(PROJECT_ROOT, widgetPath);
  const widget = existsSync(widgetFull) ? readFileSync(widgetFull, "utf8") : "";

  if (appTarget === null) {
    violations.push(`${projectPath}: missing Wotann app target`);
  } else {
    if (!/target:\s*WotannLiveActivity[\s\S]{0,120}embed:\s*true/.test(appTarget)) {
      violations.push(`${projectPath}: Wotann target must embed WotannLiveActivity`);
    }
    if (!appTarget.includes("NSSupportsLiveActivities: true")) {
      violations.push(`${projectPath}: Wotann target must declare NSSupportsLiveActivities`);
    }
    if (!appTarget.includes("PRODUCT_BUNDLE_IDENTIFIER: com.wotann.appios")) {
      violations.push(`${projectPath}: Wotann app bundle id must remain com.wotann.appios`);
    }
  }

  if (liveTarget === null) {
    violations.push(`${projectPath}: missing WotannLiveActivity target`);
  } else {
    for (const required of [
      "type: app-extension",
      "path: LiveActivityExtension",
      "path: Shared/WotannLiveActivityAttributes.swift",
      "NSSupportsLiveActivities: true",
      "NSExtensionPointIdentifier: com.apple.widgetkit-extension",
      "PRODUCT_BUNDLE_IDENTIFIER: com.wotann.appios.liveactivity",
      "APPLICATION_EXTENSION_API_ONLY: YES",
    ]) {
      if (!liveTarget.includes(required)) {
        violations.push(`${projectPath}: WotannLiveActivity target must include ${required}`);
      }
    }
  }

  if (!widget.includes("@main") || !widget.includes("WidgetBundle")) {
    violations.push(`${widgetPath}: Live Activity extension must expose a @main WidgetBundle`);
  }
  if (!widget.includes("ActivityConfiguration(for: WotannLiveActivityAttributes.self)")) {
    violations.push(`${widgetPath}: Live Activity widget must render WotannLiveActivityAttributes`);
  }

  return { name: "ios-live-activity-contract", violations };
}

/**
 * D14: the iOS Share extension and app must use one configurable App Group identifier. The group id is
 * reserved in the Apple Developer portal, so hard-coding a taken identifier blocks device builds, while
 * silently falling back to standard defaults makes the Share extension look successful but strand data
 * inside the extension's private container.
 */
export function checkIosShareIntakeContract(): CheckResult {
  const violations: string[] = [];
  const projectPath = "apps/ios/project.yml";
  const projectFull = join(PROJECT_ROOT, projectPath);
  const project = existsSync(projectFull) ? readFileSync(projectFull, "utf8") : "";
  const appEntitlementsPath = "apps/ios/Sources/Wotann/Wotann.entitlements";
  const shareEntitlementsPath = "apps/ios/ShareExtension/WotannShare.entitlements";
  const appInfoPath = "apps/ios/Sources/Wotann/Info.plist";
  const shareInfoPath = "apps/ios/ShareExtension/Info.plist";
  const storePath = "apps/ios/Shared/SharedIntakeStore.swift";
  const shareControllerPath = "apps/ios/ShareExtension/ShareViewController.swift";
  const appEntitlements = existsSync(join(PROJECT_ROOT, appEntitlementsPath)) ? readFileSync(join(PROJECT_ROOT, appEntitlementsPath), "utf8") : "";
  const shareEntitlements = existsSync(join(PROJECT_ROOT, shareEntitlementsPath)) ? readFileSync(join(PROJECT_ROOT, shareEntitlementsPath), "utf8") : "";
  const appInfo = existsSync(join(PROJECT_ROOT, appInfoPath)) ? readFileSync(join(PROJECT_ROOT, appInfoPath), "utf8") : "";
  const shareInfo = existsSync(join(PROJECT_ROOT, shareInfoPath)) ? readFileSync(join(PROJECT_ROOT, shareInfoPath), "utf8") : "";
  const store = existsSync(join(PROJECT_ROOT, storePath)) ? readFileSync(join(PROJECT_ROOT, storePath), "utf8") : "";
  const shareController = existsSync(join(PROJECT_ROOT, shareControllerPath)) ? readFileSync(join(PROJECT_ROOT, shareControllerPath), "utf8") : "";

  if (!project.includes("WOTANN_APP_GROUP_IDENTIFIER: group.com.gabrielvuksani.wotann.shared")) {
    violations.push(`${projectPath}: define the default WOTANN_APP_GROUP_IDENTIFIER build setting`);
  }
  if ((project.match(/WotannAppGroupIdentifier: \$\(WOTANN_APP_GROUP_IDENTIFIER\)/g) ?? []).length < 2) {
    violations.push(`${projectPath}: app and Share extension Info.plists must expose WotannAppGroupIdentifier`);
  }
  for (const [path, text] of [[appEntitlementsPath, appEntitlements], [shareEntitlementsPath, shareEntitlements]] as const) {
    if (!text.includes("<string>$(WOTANN_APP_GROUP_IDENTIFIER)</string>")) {
      violations.push(`${path}: App Group entitlement must use WOTANN_APP_GROUP_IDENTIFIER`);
    }
    if (text.includes("group.com.wotann.shared")) {
      violations.push(`${path}: must not hard-code the contested group.com.wotann.shared id`);
    }
  }
  for (const [path, text] of [[appInfoPath, appInfo], [shareInfoPath, shareInfo]] as const) {
    if (!text.includes("<key>WotannAppGroupIdentifier</key>") || !text.includes("<string>$(WOTANN_APP_GROUP_IDENTIFIER)</string>")) {
      violations.push(`${path}: Info.plist must expose WotannAppGroupIdentifier from the build setting`);
    }
  }
  if (!store.includes("Bundle.main.object(forInfoDictionaryKey: \"WotannAppGroupIdentifier\")")) {
    violations.push(`${storePath}: SharedIntakeStore must read the App Group id from Info.plist`);
  }
  if (!store.includes("UserDefaults(suiteName: appGroup)") || store.includes("?? .standard")) {
    violations.push(`${storePath}: Share intake must not silently fall back to private standard defaults`);
  }
  if (!shareController.includes("guard SharedIntakeStore.enqueue") || !shareController.includes("WOTANN_APP_GROUP_IDENTIFIER")) {
    violations.push(`${shareControllerPath}: Share extension must surface App Group storage failure`);
  }

  return { name: "ios-share-intake-contract", violations };
}

/**
 * D15: the iOS companion shortcuts should keep exposing phone-native capture entry points. Siri and
 * Shortcuts are a durable differentiation surface; a source-only refactor should not silently drop the
 * ambient "remember this" path that feeds the Mac agent through the App Group intake queue.
 */
export function checkIosCompanionShortcutsContract(): CheckResult {
  const violations: string[] = [];
  const intentsPath = "apps/ios/Sources/Wotann/WotannIntents.swift";
  const intakePath = "apps/ios/Shared/SharedIntakeStore.swift";
  const youPath = "apps/ios/Sources/Wotann/AccountScreen.swift";
  const intents = existsSync(join(PROJECT_ROOT, intentsPath)) ? readFileSync(join(PROJECT_ROOT, intentsPath), "utf8") : "";
  const intake = existsSync(join(PROJECT_ROOT, intakePath)) ? readFileSync(join(PROJECT_ROOT, intakePath), "utf8") : "";
  const you = existsSync(join(PROJECT_ROOT, youPath)) ? readFileSync(join(PROJECT_ROOT, youPath), "utf8") : "";

  for (const required of [
    "struct RememberWithWotannIntent: AppIntent",
    "What should Wotann remember?",
    "Remember this for me:",
    "SharedIntakeSource.memoryShortcut",
    "RememberWithWotannIntent()",
    "Remember with \\(.applicationName)",
    "Capture a memory in \\(.applicationName)",
  ]) {
    if (!intents.includes(required)) violations.push(`${intentsPath}: missing ${required}`);
  }
  if (!intake.includes("static let memoryShortcut = \"Memory Shortcut\"")) {
    violations.push(`${intakePath}: shared intake must keep a distinct Memory Shortcut source`);
  }
  for (const required of ["iPhone companion", "Siri memory capture", "Live Activity", "Location triggers"]) {
    if (!you.includes(required)) violations.push(`${youPath}: companion surface must mention ${required}`);
  }

  return { name: "ios-companion-shortcuts-contract", violations };
}

/** D16: first-run native onboarding fronts permission prompts and cannot mark deferred setup as done. */
export function checkNativeOnboardingPermissionsContract(): CheckResult {
  const violations: string[] = [];
  const iosPairingPath = "apps/ios/Sources/Wotann/PairingView.swift";
  const iosRootPath = "apps/ios/Sources/Wotann/RootView.swift";
  const iosAccessGatePath = "apps/ios/Sources/Wotann/IPhoneAccessGateView.swift";
  const iosInfoPath = "apps/ios/Sources/Wotann/Info.plist";
  const iosMissionControlPath = "apps/ios/Sources/Wotann/MissionControlView.swift";
  const iosAccountPath = "apps/ios/Sources/Wotann/AccountScreen.swift";
  const iosSettingsPath = "apps/ios/Sources/Wotann/SettingsView.swift";
  const iosProjectPath = "apps/ios/project.yml";
  const macOnboardingPath = "apps/macos/Sources/Wotann/OnboardingView.swift";
  const macAppModelPath = "apps/macos/Sources/Wotann/AppModel+Permissions.swift";
  const macInfoPath = "apps/macos/Resources/Info.plist";
  const read = (path: string) => existsSync(join(PROJECT_ROOT, path)) ? readFileSync(join(PROJECT_ROOT, path), "utf8") : "";
  const iosPairing = read(iosPairingPath), iosRoot = read(iosRootPath), iosAccessGate = read(iosAccessGatePath);
  const iosInfo = read(iosInfoPath), iosMissionControl = read(iosMissionControlPath), iosAccount = read(iosAccountPath), iosSettings = read(iosSettingsPath), iosProject = read(iosProjectPath);
  const macOnboarding = read(macOnboardingPath), macAppModel = read(macAppModelPath), macInfo = read(macInfoPath);

  for (const required of ["Camera", "Photos", "Location", "Notifications", "Voice", "Calendar", "Reminders", "Mac link"]) {
    if (!iosPairing.includes(`title: "${required}"`)) violations.push(`${iosPairingPath}: iPhone onboarding must show ${required}`);
  }
  for (const required of [
    "LocalNetworkPermissionPrimer.request()",
    "AVCaptureDevice.requestAccess(for: .video)",
    "PHPhotoLibrary.requestAuthorization(for: .readWrite)",
    "requestLocationAuthorization(location)",
    "IPhoneNotificationPermissionState.request()",
    "VoicePermissionSummary.requestAll()",
    "AwayEventKitHands.shared.requestCalendarAccess()",
    "AwayEventKitHands.shared.requestRemindersAccess()",
    "appLock.primeOnboardingAuthentication()",
  ]) {
    if (!iosPairing.includes(required)) violations.push(`${iosPairingPath}: iPhone onboarding requestAll must call ${required}`);
  }
  for (const [path, source] of [
    [iosMissionControlPath, iosMissionControl],
    [iosAccountPath, iosAccount],
    [iosSettingsPath, iosSettings],
  ] as const) {
    if (!source.includes("IPhoneAccessRepairCard()")) violations.push(`${path}: signed-in UI must keep missing iPhone permissions repairable`);
  }
  if (!iosRoot.includes("IPhoneAccessGateView")) violations.push(`${iosRootPath}: signed-in routing must keep iPhone permission onboarding visible after Mac readiness`);
  for (const required of ["@State private var skippedForNow = false", "!skippedForNow && !permissionsOnboardingDone && !permissions.allReady", "skippedForNow = true", "IPhonePermissionCard(", "IPhonePermissionSummary.requestAll(location: app.locationTriggers, appLock: appLock)", "permissionsOnboardingDone = updated.allReady"]) {
    if (!iosAccessGate.includes(required)) violations.push(`${iosAccessGatePath}: access gate must preserve ${required}`);
  }
  if (iosAccessGate.includes("Button(\"Continue for now\") {\n                            permissionsOnboardingDone = true")) violations.push(`${iosAccessGatePath}: Continue for now must not persist permission onboarding as complete`);
  for (const required of [
    "NSCameraUsageDescription",
    "NSCalendarsUsageDescription",
    "NSCalendarsWriteOnlyAccessUsageDescription",
    "NSFaceIDUsageDescription",
    "NSLocalNetworkUsageDescription",
    "NSLocationAlwaysAndWhenInUseUsageDescription",
    "NSLocationWhenInUseUsageDescription",
    "NSMicrophoneUsageDescription",
    "NSPhotoLibraryUsageDescription",
    "NSRemindersFullAccessUsageDescription",
    "NSRemindersUsageDescription",
    "NSSpeechRecognitionUsageDescription",
    "NSBonjourServices",
  ]) {
    if (!iosInfo.includes(required)) violations.push(`${iosInfoPath}: missing ${required}`);
    if (!iosProject.includes(required)) violations.push(`${iosProjectPath}: generated project settings must include ${required}`);
  }

  for (const required of [
    "Computer control",
    "Screen vision",
    "App actions & triggers",
    "Notifications",
    "Voice input",
    "Phone link",
  ]) {
    if (!macOnboarding.includes(`title: "${required}"`)) violations.push(`${macOnboardingPath}: Mac onboarding must show ${required}`);
  }
  for (const required of [
    "BridgeHost.shared.start()",
    "requestComputerControl()",
    "requestScreenRecording()",
    "requestAppAutomation()",
    "requestNotifications()",
    "requestVoiceInput()",
  ]) {
    if (!macAppModel.includes(required)) violations.push(`${macAppModelPath}: Mac onboarding requestAll must call ${required}`);
  }
  for (const required of ["permissionsOnboardingDeferred", "func deferPermissionsOnboarding()", "guard auth?.ready == true, !permissionsOnboardingDeferred else { return false }"]) if (!macAppModel.includes(required)) violations.push(`${macAppModelPath}: Mac permission onboarding must preserve temporary deferral ${required}`);
  if (macAppModel.includes("guard auth?.ready == true, !permissionsOnboardingDone else { return false }")) violations.push(`${macAppModelPath}: durable done flag must not hide missing Mac permissions`); if (!read("apps/macos/Sources/Wotann/RootView.swift").includes("!app.permissionsOnboardingDeferred")) violations.push("apps/macos/Sources/Wotann/RootView.swift: phone-link onboarding must honor only temporary deferral");
  for (const required of [
    "NSLocalNetworkUsageDescription",
    "NSAppleEventsUsageDescription",
    "NSMicrophoneUsageDescription",
    "NSSpeechRecognitionUsageDescription",
  ]) {
    if (!macInfo.includes(required)) violations.push(`${macInfoPath}: missing ${required}`);
  }

  return { name: "native-onboarding-permissions-contract", violations };
}

/** D18: iOS conversation live updates stay off token-level and row-level hot paths. */
export function checkIosConversationPerformanceContract(): CheckResult {
  const violations: string[] = [];
  const viewPath = "apps/ios/Sources/Wotann/ThreadView.swift";
  const stagePath = "apps/ios/Sources/Wotann/ThreadStage.swift";
  const messagesPath = "apps/ios/Sources/Wotann/ThreadMessages.swift";
  const composerPath = "apps/ios/Sources/Wotann/ThreadComposer.swift";
  const newConversationPath = "apps/ios/Sources/Wotann/ThreadNewConversation.swift";
  const turnModelPath = "apps/ios/Sources/Wotann/ThreadTurnModels.swift";
  const view = existsSync(join(PROJECT_ROOT, viewPath)) ? readFileSync(join(PROJECT_ROOT, viewPath), "utf8") : "";
  const stage = existsSync(join(PROJECT_ROOT, stagePath)) ? readFileSync(join(PROJECT_ROOT, stagePath), "utf8") : "";
  const messages = existsSync(join(PROJECT_ROOT, messagesPath)) ? readFileSync(join(PROJECT_ROOT, messagesPath), "utf8") : "";
  const composer = existsSync(join(PROJECT_ROOT, composerPath)) ? readFileSync(join(PROJECT_ROOT, composerPath), "utf8") : "";
  const newConversation = existsSync(join(PROJECT_ROOT, newConversationPath)) ? readFileSync(join(PROJECT_ROOT, newConversationPath), "utf8") : "";
  const turnModel = existsSync(join(PROJECT_ROOT, turnModelPath)) ? readFileSync(join(PROJECT_ROOT, turnModelPath), "utf8") : "";

  if (!view.includes("let latestTurnId = model.latest?.id") || view.includes("turn.id == model.latest?.id")) {
    violations.push(`${viewPath}: ThreadConversation must snapshot latestTurnId instead of reading model.latest inside each row`);
  }
  if (!composer.includes('Image(systemName: "shield.fill")') || composer.includes("questionmark.shield") || composer.includes("exclamationmark.shield")) {
    violations.push(`${composerPath}: Ask-first access icon must use a stable shield base, not a missing compound shield symbol`);
  }
  if (!messages.includes("if live {\n            Text(text).textSelection(.disabled)") || !messages.includes("if !live { parsed = Self.render(text) }")) {
    violations.push(`${messagesPath}: ThreadAnswer must render live text plainly and parse markdown only after settling`);
  }
  if (!turnModel.includes("@ObservationIgnored var liveStageState = LiveStageTurnState()")) {
    violations.push(`${turnModelPath}: Turn must keep an ignored cached LiveStageTurnState for the Watch card`);
  }
  if (!turnModel.includes("var liveStageRevision = 0")) {
    violations.push(`${turnModelPath}: Turn must expose a coarse liveStageRevision signal`);
  }
  if (!stage.includes("_ = turn.liveStageRevision") || !stage.includes("let state = turn.liveStageState")) {
    violations.push(`${stagePath}: LiveStageSnapshot must observe liveStageRevision and read liveStageState`);
  }
  if (stage.includes("Array(turn.steps.suffix(")) {
    violations.push(`${stagePath}: LiveStageSnapshot must not rebuild directly from turn.steps`);
  }
  const liveSignalStart = newConversation.indexOf("private var liveSignal: String");
  const liveSignalEnd = liveSignalStart >= 0 ? newConversation.indexOf("\n    }\n}", liveSignalStart) : -1;
  const liveSignalBlock = liveSignalStart >= 0 && liveSignalEnd > liveSignalStart ? newConversation.slice(liveSignalStart, liveSignalEnd) : "";
  if (!liveSignalBlock.includes("turn.liveStageRevision") || liveSignalBlock.includes("turn.steps.count") || liveSignalBlock.includes("turn.actionStepCount")) {
    violations.push(`${newConversationPath}: ConversationScrollFollower must use liveStageRevision, not raw step/action counts`);
  }

  return { name: "ios-conversation-performance-contract", violations };
}

/** D19: iOS conversation chrome should wrap/scale user-visible names instead of truncating. */
export function checkIosConversationFitContract(): CheckResult {
  const violations: string[] = [];
  const threadPath = "apps/ios/Sources/Wotann/ThreadView.swift";
  const newConversationPath = "apps/ios/Sources/Wotann/ThreadNewConversation.swift";
  const chromePath = "apps/ios/Sources/Wotann/MissionControlChrome.swift";
  const settingsPath = "apps/ios/Sources/Wotann/SettingsView.swift";
  const thread = existsSync(join(PROJECT_ROOT, threadPath)) ? readFileSync(join(PROJECT_ROOT, threadPath), "utf8") : "";
  const newConversation = existsSync(join(PROJECT_ROOT, newConversationPath)) ? readFileSync(join(PROJECT_ROOT, newConversationPath), "utf8") : "";
  const chrome = existsSync(join(PROJECT_ROOT, chromePath)) ? readFileSync(join(PROJECT_ROOT, chromePath), "utf8") : "";
  const settings = existsSync(join(PROJECT_ROOT, settingsPath)) ? readFileSync(join(PROJECT_ROOT, settingsPath), "utf8") : "";

  const headerTitleStart = thread.indexOf("Text(headerTitle)");
  const headerTitleEnd = headerTitleStart >= 0 ? thread.indexOf("\n            }\n            HStack", headerTitleStart) : -1;
  const headerTitleBlock = headerTitleStart >= 0 && headerTitleEnd > headerTitleStart ? thread.slice(headerTitleStart, headerTitleEnd) : "";
  if (!headerTitleBlock.includes(".lineLimit(nil)") || !headerTitleBlock.includes(".fixedSize(horizontal: false, vertical: true)")) {
    violations.push(`${threadPath}: ThreadHeader title must wrap instead of truncating`);
  }

  const conversationProjectStart = newConversation.indexOf('Text(current?.name ?? "No project")');
  const conversationProjectEnd = conversationProjectStart >= 0 ? newConversation.indexOf('Image(systemName: "chevron.down")', conversationProjectStart) : -1;
  const conversationProjectBlock = conversationProjectStart >= 0 && conversationProjectEnd > conversationProjectStart
    ? newConversation.slice(conversationProjectStart, conversationProjectEnd)
    : "";
  if (!conversationProjectBlock.includes(".lineLimit(2)") || !conversationProjectBlock.includes(".fixedSize(horizontal: false, vertical: true)")) {
    violations.push(`${newConversationPath}: conversation project chip must wrap long project names`);
  }

  const homeProjectStart = chrome.indexOf("struct ProjectChip");
  const homeProjectEnd = homeProjectStart >= 0 ? chrome.indexOf("struct ProjectMenu", homeProjectStart) : -1;
  const homeProjectBlock = homeProjectStart >= 0 && homeProjectEnd > homeProjectStart ? chrome.slice(homeProjectStart, homeProjectEnd) : "";
  if (!homeProjectBlock.includes(".lineLimit(2)") || !homeProjectBlock.includes(".fixedSize(horizontal: false, vertical: true)")) {
    violations.push(`${chromePath}: home project chip must wrap long project names`);
  }

  const connPillStart = chrome.indexOf("struct ConnPill");
  const connPillBlock = connPillStart >= 0 ? chrome.slice(connPillStart) : "";
  if (!connPillBlock.includes(".lineLimit(2)") || !connPillBlock.includes(".fixedSize(horizontal: false, vertical: true)")) {
    violations.push(`${chromePath}: Mac connection pill must wrap long Mac names`);
  }
  if (thread.includes(".ignoresSafeArea(edges: .bottom)") || newConversation.includes(".padding(.bottom, 132)") || !newConversation.includes("alignment: .bottom") || settings.includes(".padding(.bottom, 36)") || !settings.includes(".padding(.bottom, TabScrollMetrics.bottomTail)")) {
    violations.push(`${threadPath}/${newConversationPath}/${settingsPath}: conversation and Settings bottom chrome must respect safe areas`);
  }

  return { name: "ios-conversation-fit-contract", violations };
}

/** D20: closed-lid availability must stay first-class, not buried as vague sleep copy. */
export function checkClosedLidAvailabilityContract(): CheckResult {
  const violations: string[] = [];
  for (const path of ["apps/macos/Sources/Wotann/SettingsAutonomy.swift", "apps/ios/Sources/Wotann/SettingsAutonomyPage.swift"]) {
    const text = existsSync(join(PROJECT_ROOT, path)) ? readFileSync(join(PROJECT_ROOT, path), "utf8") : "";
    for (const required of ["Closed-lid MacBook", "display signal", "dummy plug"]) {
      if (!text.includes(required)) violations.push(`${path}: Stay Available must surface ${required}`);
    }
  }
  return { name: "closed-lid-availability-contract", violations };
}

/**
 * D17: Autopilot is only trustworthy if users can see which background work is ready, which work is
 * bounded by review, and which work is held by the daily cap. This guards the same-name briefing RPC and
 * the native cards that explain pre-approved recipe exceptions.
 */
export function checkAutopilotBriefingContract(): CheckResult {
  const violations: string[] = [];
  const briefingPath = "src/autonomy/briefing.ts";
  const rpcPath = "src/rpc/methods/autonomy-briefing.ts";
  const macModelsPath = "apps/macos/Sources/Wotann/AutonomyModels.swift";
  const iosModelsPath = "apps/ios/Sources/Wotann/AutonomyWireModels.swift";
  const macSettingsPath = "apps/macos/Sources/Wotann/SettingsAutonomy.swift";
  const iosSettingsPath = "apps/ios/Sources/Wotann/SettingsAutonomyPage.swift";
  const iosMissionPath = "apps/ios/Sources/Wotann/MissionControlProactive.swift";
  const briefing = existsSync(join(PROJECT_ROOT, briefingPath)) ? readFileSync(join(PROJECT_ROOT, briefingPath), "utf8") : "";
  const rpc = existsSync(join(PROJECT_ROOT, rpcPath)) ? readFileSync(join(PROJECT_ROOT, rpcPath), "utf8") : "";
  const macModels = existsSync(join(PROJECT_ROOT, macModelsPath)) ? readFileSync(join(PROJECT_ROOT, macModelsPath), "utf8") : "";
  const iosModels = existsSync(join(PROJECT_ROOT, iosModelsPath)) ? readFileSync(join(PROJECT_ROOT, iosModelsPath), "utf8") : "";
  const macSettings = existsSync(join(PROJECT_ROOT, macSettingsPath)) ? readFileSync(join(PROJECT_ROOT, macSettingsPath), "utf8") : "";
  const iosSettings = existsSync(join(PROJECT_ROOT, iosSettingsPath)) ? readFileSync(join(PROJECT_ROOT, iosSettingsPath), "utf8") : "";
  const iosMission = existsSync(join(PROJECT_ROOT, iosMissionPath)) ? readFileSync(join(PROJECT_ROOT, iosMissionPath), "utf8") : "";

  for (const required of [
    "readyToRunCount",
    "needsReviewCount",
    "heldByAutopilotLimit",
    "preapprovedRecipeCount",
  ]) {
    if (!briefing.includes(required)) violations.push(`${briefingPath}: missing ${required}`);
    if (!rpc.includes(required)) violations.push(`${rpcPath}: missing ${required}`);
  }
  for (const required of ["preapproved_recipe", "limited_act"]) {
    if (!briefing.includes(required)) violations.push(`${briefingPath}: missing ${required}`);
  }
  for (const [path, text] of [[macModelsPath, macModels], [iosModelsPath, iosModels]] as const) {
    for (const required of ["queueLabel", "queueDetail", "heldByAutopilotLimit", "readyToRunCount", "needsReviewCount"]) {
      if (!text.includes(required)) violations.push(`${path}: native Autopilot briefing model missing ${required}`);
    }
  }
  for (const [path, text] of [[macSettingsPath, macSettings], [iosSettingsPath, iosSettings], [iosMissionPath, iosMission]] as const) {
    for (const required of ["Ready", "Review", "Held"]) {
      if (!text.includes(required)) violations.push(`${path}: Autopilot queue surface missing ${required}`);
    }
  }

  return { name: "autopilot-briefing-contract", violations };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export function allChecks(): CheckResult[] {
  return [
    checkFileSize(),
    checkCorePurity(),
    checkWired(),
    checkDispatcher(),
    checkGeneratedStats(),
    checkBrowserPageStateContract(),
    checkMemoryFtsSafety(),
    checkPersonaFallback(),
    checkAlwaysPromptPolicy(),
    checkRpcMethodWiring(),
    checkCiRequiredChecks(),
    checkHumanLoopPolicy(),
    checkIosLiveActivityContract(),
    checkIosShareIntakeContract(),
    checkIosCompanionShortcutsContract(),
    checkNativeOnboardingPermissionsContract(),
    checkIosConversationPerformanceContract(),
    checkIosConversationFitContract(),
    checkClosedLidAvailabilityContract(),
    checkMacCapabilitiesSurfaceContract(),
    checkAutopilotBriefingContract(),
  ];
}

/** Print results; return the total violation count (0 = healthy). */
export function reportChecks(results: readonly CheckResult[]): number {
  let total = 0;
  for (const r of results) {
    if (r.violations.length === 0) {
      console.log(`  ok   ${r.name}`);
    } else {
      total += r.violations.length;
      console.error(`  FAIL ${r.name}`);
      for (const v of r.violations) console.error(`         ${v}`);
    }
  }
  console.log(total === 0 ? "immune system: all checks passed" : `immune system: ${total} violation(s)`);
  return total;
}
