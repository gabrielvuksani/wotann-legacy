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

export function formatControlInventory(result: CuResult, limit: number): string {
  const app = result.app ?? "the app";
  const controls = controlTargets(result.elements ?? [], limit, result.app);
  if (controls.length === 0) return `No actionable controls were readable in ${app}.`;
  return [
    `Actionable controls in ${app}:`,
    ...controls.map(controlLine),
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
    ctx.onStage?.(desktopStageFrame(app, result.elements ?? [], { verb: "read", intent: `Listing controls in ${app}` }));
    const data: Json = {
      app,
      controlCount: (result.elements ?? []).filter(isActionableControl).length,
      controls: controls.map(controlJson),
    };
    return {
      ok: true,
      content: formatControlInventory(result, limit),
      data,
    };
  },
});
