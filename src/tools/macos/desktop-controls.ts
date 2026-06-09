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
}

export function controlTargets(elements: readonly CuElement[], limit: number): readonly DesktopControlTarget[] {
  return elements
    .filter(isActionableControl)
    .slice(0, limit)
    .map((el) => ({
      role: el.role,
      name: el.name,
      depth: el.depth,
      ...(el.x !== undefined ? { x: el.x } : {}),
      ...(el.y !== undefined ? { y: el.y } : {}),
      canClick: true,
      canSetValue: controlCanSetValue(el.role),
    }));
}

function controlLine(control: DesktopControlTarget): string {
  const name = control.name.trim().length > 0 ? ` "${control.name}"` : " (unnamed)";
  const point = control.x !== undefined && control.y !== undefined ? ` at ${control.x},${control.y}` : "";
  const verbs = control.canSetValue ? "click/set" : "click";
  return `- ${control.role}${name}${point} (${verbs})`;
}

export function formatControlInventory(result: CuResult, limit: number): string {
  const app = result.app ?? "the app";
  const controls = controlTargets(result.elements ?? [], limit);
  if (controls.length === 0) return `No actionable controls were readable in ${app}.`;
  return [
    `Actionable controls in ${app}:`,
    ...controls.map(controlLine),
    "Use desktop_click with a role/title for named controls, desktop_set_value for named text fields, and desktop_screenshot for unnamed visual targets.",
  ].join("\n");
}

function controlJson(control: DesktopControlTarget): Json {
  return {
    role: control.role,
    name: control.name,
    depth: control.depth,
    canClick: control.canClick,
    canSetValue: control.canSetValue,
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
    const controls = controlTargets(result.elements ?? [], limit);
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
