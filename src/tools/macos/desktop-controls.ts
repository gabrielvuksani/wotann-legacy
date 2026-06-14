import { z } from "zod";

import type { Json } from "../../shared/json";
import { desktopStageFrame } from "../../stage/frame";
import type { ToolContext } from "../types";
import { defineTool } from "../define";
import { failure, runCu, type CuResult } from "./computer-use";

type CuElement = NonNullable<CuResult["elements"]>[number];

const CONTROL_ROLES = new Set([
  "AXButton",
  "AXTextField",
  "AXTextArea",
  "AXSearchField",
  "AXCheckBox",
  "AXRadioButton",
  "AXPopUpButton",
  "AXMenuButton",
  "AXComboBox",
  "AXLink",
  "AXMenuItem",
  "AXSlider",
  "AXTab",
  "AXDisclosureTriangle",
]);

function cleanRole(role: string): string {
  return role.trim().replace(/^AX/i, "").toLowerCase();
}

export function isActionableControl(el: Pick<CuElement, "role">): boolean {
  if (CONTROL_ROLES.has(el.role)) return true;
  return CONTROL_ROLES.has(`AX${cleanRole(el.role)}`);
}

function controlCanSetValue(role: string): boolean {
  const clean = cleanRole(role);
  return clean === "textfield" || clean === "textarea" || clean === "searchfield" || clean === "combobox";
}

export interface DesktopControlTarget {
  readonly role: string;
  readonly name: string;
  readonly depth: number;
  readonly x?: number;
  readonly y?: number;
  readonly canClick: boolean;
  readonly canSetValue: boolean;
  readonly suggestedAction: DesktopControlActionHint;
}

export interface DesktopControlActionHint {
  readonly tool: "desktop_click" | "desktop_set_value" | "desktop_screenshot";
  readonly arguments: Record<string, string>;
  readonly missing?: readonly string[];
  readonly note?: string;
}

export interface DesktopControlPlanHint {
  readonly tool: "desktop_execute";
  readonly title: string;
  readonly intent: string;
  readonly arguments: {
    readonly intent: string;
    readonly steps: readonly Json[];
  };
  readonly missing: readonly string[];
  readonly reason: string;
  readonly sourceControls: readonly {
    readonly role: string;
    readonly name: string;
  }[];
}

function actionArguments(control: Pick<DesktopControlTarget, "role" | "name">, app?: string): Record<string, string> {
  const args: Record<string, string> = { role: control.role };
  const title = control.name.trim();
  if (title.length > 0) args["title"] = title;
  if (app !== undefined && app.trim().length > 0) args["app"] = app.trim();
  return args;
}

function suggestedActionFor(control: Pick<DesktopControlTarget, "role" | "name" | "canSetValue">, app?: string): DesktopControlActionHint {
  const title = control.name.trim();
  if (title.length === 0) {
    return {
      tool: "desktop_screenshot",
      arguments: app !== undefined && app.trim().length > 0 ? { app: app.trim() } : {},
      note: "Unnamed control: inspect the app image before using point-based click tools.",
    };
  }
  if (control.canSetValue) {
    return {
      tool: "desktop_set_value",
      arguments: actionArguments(control, app),
      missing: ["value"],
    };
  }
  return {
    tool: "desktop_click",
    arguments: actionArguments(control, app),
  };
}

export function controlTargets(elements: readonly CuElement[], limit: number, app?: string): readonly DesktopControlTarget[] {
  return elements
    .filter(isActionableControl)
    .slice(0, limit)
    .map((el) => {
      const target = {
        role: el.role,
        name: el.name,
        depth: el.depth,
        ...(el.x !== undefined ? { x: el.x } : {}),
        ...(el.y !== undefined ? { y: el.y } : {}),
        canClick: true,
        canSetValue: controlCanSetValue(el.role),
      };
      return {
        ...target,
        suggestedAction: suggestedActionFor(target, app),
      };
    });
}

const PRIMARY_ACTION_PATTERNS = [
  /^(add|apply|continue|create|done|go|next|ok|open|reply|save|search|send|submit)$/i,
  /^(add|apply|create|reply|save|search|send|submit)\b/i,
];
const TRANSIENT_COMMIT_PATTERNS = [
  /^(done|ok|send|submit)$/i,
  /^(send|submit)\b/i,
];
const FOLLOW_UP_WAIT_MS = 5_000;

function isPrimaryClickControl(control: DesktopControlTarget): boolean {
  if (control.canSetValue) return false;
  if (control.suggestedAction.tool !== "desktop_click") return false;
  const name = control.name.trim();
  if (name.length === 0) return false;
  const role = cleanRole(control.role);
  if (!["button", "link", "menubutton", "menuitem", "popupbutton"].includes(role)) return false;
  return PRIMARY_ACTION_PATTERNS.some((pattern) => pattern.test(name));
}

function fieldUsesReturn(control: DesktopControlTarget): boolean {
  const name = control.name.trim();
  return cleanRole(control.role) === "searchfield" || /\b(find|filter|search)\b/i.test(name);
}

function distance(a: DesktopControlTarget, b: DesktopControlTarget): number {
  if (a.x === undefined || a.y === undefined || b.x === undefined || b.y === undefined) return Number.POSITIVE_INFINITY;
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function nearestPrimaryAction(field: DesktopControlTarget, controls: readonly DesktopControlTarget[]): DesktopControlTarget | undefined {
  const candidates = controls.filter(isPrimaryClickControl);
  if (candidates.length === 0) return undefined;
  const fieldIndex = controls.indexOf(field);
  const afterField = fieldIndex >= 0 ? candidates.filter((candidate) => controls.indexOf(candidate) > fieldIndex) : [];
  const pool = afterField.length > 0 ? afterField : candidates;
  return [...pool].sort((a, b) => {
    const byDistance = distance(field, a) - distance(field, b);
    if (Number.isFinite(byDistance) && byDistance !== 0) return byDistance;
    return a.depth - b.depth;
  })[0];
}

function sourceControl(control: DesktopControlTarget): { readonly role: string; readonly name: string } {
  return { role: control.role, name: control.name };
}

function fieldPlanName(field: DesktopControlTarget): string {
  const name = field.name.trim();
  return name.length > 0 ? name : "editable field";
}

function setValueStep(control: DesktopControlTarget, app?: string): Json {
  const step: Record<string, Json> = { action: "set_value", role: control.role, value: "<value>" };
  const title = control.name.trim();
  if (title.length > 0) step["title"] = title;
  if (app !== undefined && app.trim().length > 0) step["app"] = app.trim();
  return step;
}

function clickStep(control: DesktopControlTarget, app?: string): Json {
  const step: Record<string, Json> = { action: "click", role: control.role };
  const title = control.name.trim();
  if (title.length > 0) step["title"] = title;
  if (app !== undefined && app.trim().length > 0) step["app"] = app.trim();
  return step;
}

function keyStep(key: string): Json {
  return { action: "key", key };
}

function transientCommitAction(control: DesktopControlTarget): boolean {
  const role = cleanRole(control.role);
  if (!["button", "menubutton", "menuitem"].includes(role)) return false;
  const name = control.name.trim();
  return name.length > 0 && TRANSIENT_COMMIT_PATTERNS.some((pattern) => pattern.test(name));
}

function waitAbsentStep(control: DesktopControlTarget, app?: string): Json {
  const step: Record<string, Json> = {
    action: "wait",
    role: control.role,
    absent: true,
    timeoutMs: FOLLOW_UP_WAIT_MS,
  };
  const title = control.name.trim();
  if (title.length > 0) step["title"] = title;
  if (app !== undefined && app.trim().length > 0) step["app"] = app.trim();
  return step;
}

function planSteps(field: DesktopControlTarget, action: DesktopControlTarget | "return", app?: string): readonly Json[] {
  if (action === "return") return [setValueStep(field, app), keyStep("return")];
  const steps = [setValueStep(field, app), clickStep(action, app)];
  if (transientCommitAction(action)) steps.push(waitAbsentStep(action, app));
  return steps;
}

function planIntent(field: DesktopControlTarget, action: DesktopControlTarget | "return", app?: string): string {
  const appName = app !== undefined && app.trim().length > 0 ? ` in ${app.trim()}` : "";
  const fieldName = fieldPlanName(field);
  const actionName = action === "return" ? "press Return" : action.name.trim();
  return `Fill ${fieldName} and ${actionName}${appName}`;
}

function planTitle(field: DesktopControlTarget, action: DesktopControlTarget | "return"): string {
  const actionName = action === "return" ? "Return" : action.name.trim();
  return `Fill ${fieldPlanName(field)} -> ${actionName}`;
}

function planJson(plan: DesktopControlPlanHint): Json {
  return {
    tool: plan.tool,
    title: plan.title,
    intent: plan.intent,
    arguments: {
      intent: plan.arguments.intent,
      steps: plan.arguments.steps,
    },
    missing: plan.missing,
    reason: plan.reason,
    sourceControls: plan.sourceControls,
  };
}

export function suggestedControlPlans(
  controls: readonly DesktopControlTarget[],
  limit: number,
  app?: string,
): readonly DesktopControlPlanHint[] {
  const plans: DesktopControlPlanHint[] = [];
  const editableFields = controls.filter((control) => control.canSetValue);
  for (const field of controls) {
    if (!field.canSetValue) continue;
    const hasReadableName = field.name.trim().length > 0;
    const isOnlyEditableField = editableFields.length === 1 && editableFields[0] === field;
    if (!hasReadableName && !isOnlyEditableField) continue;
    const primary = nearestPrimaryAction(field, controls);
    if (primary !== undefined) {
      const intent = planIntent(field, primary, app);
      plans.push({
        tool: "desktop_execute",
        title: planTitle(field, primary),
        intent,
        arguments: {
          intent,
          steps: planSteps(field, primary, app),
        },
        missing: ["steps[0].value"],
        reason: hasReadableName
          ? "Visible editable field plus primary action control."
          : "Only visible editable field plus primary action control.",
        sourceControls: [sourceControl(field), sourceControl(primary)],
      });
    } else if (hasReadableName && fieldUsesReturn(field)) {
      const intent = planIntent(field, "return", app);
      plans.push({
        tool: "desktop_execute",
        title: planTitle(field, "return"),
        intent,
        arguments: {
          intent,
          steps: planSteps(field, "return", app),
        },
        missing: ["steps[0].value"],
        reason: "Visible search/find field with no readable submit button.",
        sourceControls: [sourceControl(field)],
      });
    }
    if (plans.length >= limit) break;
  }
  return plans;
}

function formatArgs(args: Record<string, string>, missing: readonly string[] | undefined): string {
  const printable: Record<string, string> = { ...args };
  for (const key of missing ?? []) printable[key] = `<${key}>`;
  return JSON.stringify(printable);
}

function actionSummary(action: DesktopControlActionHint): string {
  if (action.note !== undefined) return `${action.tool} (${action.note})`;
  return `${action.tool} ${formatArgs(action.arguments, action.missing)}`;
}

function actionJson(action: DesktopControlActionHint): Json {
  return {
    tool: action.tool,
    arguments: action.arguments,
    ...(action.missing !== undefined ? { missing: action.missing } : {}),
    ...(action.note !== undefined ? { note: action.note } : {}),
  };
}

function controlLine(control: DesktopControlTarget): string {
  const name = control.name.trim().length > 0 ? ` "${control.name}"` : " (unnamed)";
  const point = control.x !== undefined && control.y !== undefined ? ` at ${control.x},${control.y}` : "";
  const verbs = control.canSetValue ? "click/set" : "click";
  return `- ${control.role}${name}${point} (${verbs}) -> ${actionSummary(control.suggestedAction)}`;
}

function planLine(plan: DesktopControlPlanHint): string {
  return `- ${plan.title} -> desktop_execute ${JSON.stringify(plan.arguments)}`;
}

export function formatControlInventory(result: CuResult, limit: number): string {
  const app = result.app ?? "the app";
  const controls = controlTargets(result.elements ?? [], limit, result.app);
  if (controls.length === 0) return `No actionable controls were readable in ${app}.`;
  const plans = suggestedControlPlans(controls, 3, result.app);
  return [
    `Actionable controls in ${app}:`,
    ...controls.map(controlLine),
    ...(plans.length > 0 ? ["Suggested desktop_execute plans:", ...plans.map(planLine)] : []),
    "Use the suggested action arguments for direct controls; provide the missing value for text fields, and use desktop_screenshot for unnamed visual targets.",
  ].join("\n");
}

function controlJson(control: DesktopControlTarget): Json {
  return {
    role: control.role,
    name: control.name,
    depth: control.depth,
    canClick: control.canClick,
    canSetValue: control.canSetValue,
    suggestedAction: actionJson(control.suggestedAction),
    ...(control.x !== undefined ? { x: control.x } : {}),
    ...(control.y !== undefined ? { y: control.y } : {}),
  };
}

export const desktopListControls = defineTool({
  name: "desktop_list_controls",
  description:
    "List actionable controls in a running Mac app from the Accessibility tree, such as buttons, links, " +
    "menus, checkboxes, and text fields. Use this after desktop_list_windows or desktop_focus_window " +
    "to choose direct desktop_click or desktop_set_value targets before falling back to screenshots. " +
    "The result includes suggested action arguments for each readable control. " +
    "Reads the user's screen, so it asks first.",
  risk: "caution",
  schema: z.object({
    app: z.string().max(120).optional(),
    limit: z.number().int().min(1).max(120).optional(),
  }),
  async run(args, ctx: ToolContext) {
    const limit = args.limit ?? 80;
    const result = await runCu({ cmd: "ax_tree", app: args.app });
    if (!result.ok) return failure(result, "Could not list screen controls");
    const app = result.app ?? args.app ?? "the app";
    const controls = controlTargets(result.elements ?? [], limit, app);
    const suggestedPlans = suggestedControlPlans(controls, 3, app);
    ctx.onStage?.(desktopStageFrame(app, result.elements ?? [], { verb: "read", intent: `Listing controls in ${app}` }));
    const data: Json = {
      app,
      controlCount: (result.elements ?? []).filter(isActionableControl).length,
      controls: controls.map(controlJson),
      ...(suggestedPlans.length > 0 ? { suggestedPlans: suggestedPlans.map(planJson) } : {}),
    };
    return {
      ok: true,
      content: formatControlInventory(result, limit),
      data,
    };
  },
});
