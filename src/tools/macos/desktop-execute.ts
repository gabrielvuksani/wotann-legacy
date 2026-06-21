import { z } from "zod";
import { defineTool } from "../define";
import type { ToolContext } from "../types";
import type { Json } from "../../shared/json";
import { desktopStageFrame, type DesktopElement } from "../../stage/frame";
import {
  appNotRunning,
  desktopElementMatches,
  failure,
  runCu,
  type CuResult,
  type DesktopWaitTarget,
} from "./computer-use";
import { formatScreen } from "./format-screen";
import {
  controlTargets,
  suggestedControlPlans,
  type DesktopControlPlanHint,
  type DesktopControlTarget,
} from "./desktop-controls";

const DEFAULT_WAIT_MS = 10_000;
const WAIT_POLL_MS = 350;

const targetObjectSchema = z.object({
  role: z.string().max(60).optional(),
  title: z.string().max(200).optional(),
  text: z.string().max(200).optional(),
});

const waitStepSchema = targetObjectSchema
  .extend({
    action: z.literal("wait"),
    app: z.string().max(120).optional(),
    absent: z.boolean().optional(),
    timeoutMs: z.number().int().min(250).max(30_000).optional(),
  })
  .refine((a) => a.role !== undefined || a.title !== undefined || a.text !== undefined, "give a role, title, or text");

const assertStepSchema = targetObjectSchema
  .extend({
    action: z.literal("assert"),
    app: z.string().max(120).optional(),
    absent: z.boolean().optional(),
  })
  .refine((a) => a.role !== undefined || a.title !== undefined || a.text !== undefined, "give a role, title, or text to check");

const desktopPlanStepSchema = z.union([
  z.object({
    action: z.literal("focus"),
    app: z.string().min(1).max(120),
    title: z.string().max(200).optional(),
  }),
  z.object({ action: z.literal("read"), app: z.string().max(120).optional() }),
  z.object({
    action: z.literal("close_window"),
    app: z.string().max(120).optional(),
    title: z.string().max(200).optional(),
  }),
  z
    .object({
      action: z.literal("click"),
      role: z.string().max(60).optional(),
      title: z.string().max(200).optional(),
      app: z.string().max(120).optional(),
    })
    .refine((a) => a.role !== undefined || a.title !== undefined, "give a role or title to click"),
  z.object({ action: z.literal("type"), text: z.string().min(1).max(5000), sensitive: z.boolean().optional() }),
  z
    .object({
      action: z.literal("set_value"),
      role: z.string().max(60).optional(),
      title: z.string().max(200).optional(),
      value: z.string().min(1).max(5000),
      app: z.string().max(120).optional(),
      sensitive: z.boolean().optional(),
    })
    .refine((a) => a.role !== undefined || a.title !== undefined, "give a role or title for the field"),
  z.object({
    action: z.literal("key"),
    key: z.enum(["return", "enter", "tab", "space", "delete", "backspace", "escape", "esc", "up", "down", "left", "right"]),
  }),
  z.object({
    action: z.literal("shortcut"),
    modifiers: z.array(z.enum(["command", "shift", "option", "control"])).min(1).max(4),
    key: z.string().min(1).max(20),
  }),
  z.object({
    action: z.literal("scroll"),
    app: z.string().max(120).optional(),
    direction: z.enum(["up", "down", "left", "right"]).optional(),
    amount: z.number().int().min(1).max(20).optional(),
  }),
  waitStepSchema,
  assertStepSchema,
]);

type DesktopPlanStep = z.infer<typeof desktopPlanStepSchema>;

type StepReceipt = { readonly [key: string]: Json };

type DesktopPlanSuggestedAction = {
  readonly tool: string;
  readonly arguments: Record<string, string>;
  readonly missing?: readonly string[];
  readonly note?: string;
  readonly source: {
    readonly role: string;
    readonly name: string;
  };
};

type DesktopPlanSuggestionSet = {
  readonly actions: readonly DesktopPlanSuggestedAction[];
  readonly plans: readonly DesktopControlPlanHint[];
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function targetLabel(target: DesktopWaitTarget): string {
  const parts = [
    target.role ? `role ${target.role}` : "",
    target.title ? `"${target.title}"` : "",
    target.text ? `text "${target.text}"` : "",
  ].filter((part) => part.length > 0);
  return parts.join(" and ") || "the screen change";
}

function shortcutLabel(modifiers: readonly string[], key: string): string {
  const labels = modifiers.map((m) => ({ command: "Command", shift: "Shift", option: "Option", control: "Control" })[m] ?? m);
  labels.push(key.length === 1 ? key.toUpperCase() : key);
  return labels.join("-");
}

function receipt(index: number, step: DesktopPlanStep, ok: boolean, detail: string, app?: string): StepReceipt {
  return {
    index,
    action: step.action,
    intent: stepIntent(step),
    ok,
    ...(app !== undefined ? { app } : {}),
    ...(detail.length > 0 ? { detail } : {}),
  };
}

function stepApp(step: DesktopPlanStep): string | undefined {
  return "app" in step ? step.app : undefined;
}

function suggestedAction(control: DesktopControlTarget): DesktopPlanSuggestedAction {
  const action = control.suggestedAction;
  return {
    tool: action.tool,
    arguments: action.arguments,
    ...(action.missing !== undefined ? { missing: action.missing } : {}),
    ...(action.note !== undefined ? { note: action.note } : {}),
    source: { role: control.role, name: control.name },
  };
}

function suggestedActionData(action: DesktopPlanSuggestedAction): Json {
  return {
    tool: action.tool,
    arguments: action.arguments,
    ...(action.missing !== undefined ? { missing: [...action.missing] } : {}),
    ...(action.note !== undefined ? { note: action.note } : {}),
    source: {
      role: action.source.role,
      name: action.source.name,
    },
  };
}

function suggestedPlanData(plan: DesktopControlPlanHint): Json {
  return {
    tool: plan.tool,
    title: plan.title,
    intent: plan.intent,
    arguments: {
      intent: plan.arguments.intent,
      steps: plan.arguments.steps,
    },
    missing: [...plan.missing],
    reason: plan.reason,
    sourceControls: plan.sourceControls,
  };
}

function formatSuggestedAction(action: DesktopPlanSuggestedAction): string {
  const printable: Record<string, string> = { ...action.arguments };
  for (const key of action.missing ?? []) printable[key] = `<${key}>`;
  return `${action.tool} ${JSON.stringify(printable)}`;
}

function formatSuggestedPlan(plan: DesktopControlPlanHint): string {
  return `${plan.title}: desktop_execute ${JSON.stringify(plan.arguments)}`;
}

function suggestedActionsSummary(actions: readonly DesktopPlanSuggestedAction[]): string {
  if (actions.length === 0) return "";
  return [
    "Suggested next actions from the current screen:",
    ...actions.map((action) => `- ${formatSuggestedAction(action)}`),
  ].join("\n");
}

function suggestedPlansSummary(plans: readonly DesktopControlPlanHint[]): string {
  if (plans.length === 0) return "";
  return [
    "Suggested native plans from the current screen:",
    ...plans.map((plan) => `- ${formatSuggestedPlan(plan)}`),
  ].join("\n");
}

async function collectSuggestions(app: string | undefined, limit = 5): Promise<DesktopPlanSuggestionSet> {
  const result = await runCu({ cmd: "ax_tree", app });
  if (!result.ok) return { actions: [], plans: [] };
  const appName = result.app ?? app;
  const controls = controlTargets(result.elements ?? [], limit, appName);
  return {
    actions: controls.map(suggestedAction),
    plans: suggestedControlPlans(controls, 3, appName),
  };
}

function findMatch(result: CuResult, target: DesktopWaitTarget): DesktopElement | undefined {
  return (result.elements ?? []).find((el) => desktopElementMatches(el, target));
}

function stepIntent(step: DesktopPlanStep): string {
  switch (step.action) {
    case "focus":
      return `Focusing ${step.app}${step.title ? ` window "${step.title}"` : ""}`;
    case "read":
      return `Reading ${step.app ?? "the frontmost app"}`;
    case "close_window":
      return `Closing ${step.app ?? "the frontmost app"}${step.title ? ` window "${step.title}"` : " window"}`;
    case "click":
      return `Clicking ${step.title ?? step.role ?? "an element"}`;
    case "type":
      return step.sensitive ? "Typing sensitive text" : "Typing text";
    case "set_value":
      return step.sensitive ? `Setting sensitive text in ${step.title ?? step.role ?? "a field"}` : `Setting ${step.title ?? step.role ?? "a field"}`;
    case "key":
      return `Pressing ${step.key}`;
    case "shortcut":
      return `Pressing ${shortcutLabel(step.modifiers, step.key)}`;
    case "scroll":
      return `Scrolling ${step.direction ?? "down"}`;
    case "wait":
      return `Waiting for ${targetLabel(step)}${step.absent ? " to disappear" : ""}`;
    case "assert":
      return `Checking ${targetLabel(step)}${step.absent ? " is absent" : " is visible"}`;
  }
}

async function runAssertStep(step: Extract<DesktopPlanStep, { action: "assert" }>, ctx: ToolContext): Promise<{ ok: boolean; content: string; app?: string }> {
  const result = await runCu({ cmd: "ax_tree", app: step.app });
  if (!result.ok) {
    const failed = failure(result, "Could not read the screen for the check");
    return { ok: false, content: failed.content, app: result.app ?? step.app };
  }

  const match = findMatch(result, step);
  const absent = step.absent ?? false;
  const app = result.app ?? step.app ?? "the app";
  if ((!absent && match !== undefined) || (absent && match === undefined)) {
    ctx.onStage?.(
      desktopStageFrame(app, result.elements ?? [], {
        verb: "read",
        intent: stepIntent(step),
        ...(match !== undefined ? { target: { role: match.role, name: match.name } } : {}),
      }),
    );
    const evidence = match !== undefined ? `${match.role} "${match.name}"` : `No matching element in ${app}`;
    return { ok: true, content: `${stepIntent(step)}. Evidence: ${evidence}.`, app };
  }

  return {
    ok: false,
    content: `${stepIntent(step)} failed in ${app}.\n\nLast screen:\n${formatScreen(result)}`,
    app,
  };
}

async function runWaitStep(step: Extract<DesktopPlanStep, { action: "wait" }>, ctx: ToolContext): Promise<{ ok: boolean; content: string; app?: string }> {
  const timeoutMs = step.timeoutMs ?? DEFAULT_WAIT_MS;
  const absent = step.absent ?? false;
  const started = Date.now();

  for (;;) {
    const result = await runCu({ cmd: "ax_tree", app: step.app });
    if (!result.ok) {
      if (absent && appNotRunning(result, step.app)) {
        return {
          ok: true,
          content: `${stepIntent(step)}. Evidence: ${step.app} is not running.`,
          app: step.app,
        };
      }
      const failed = failure(result, "Could not read the screen while waiting");
      return { ok: false, content: failed.content, app: result.app ?? step.app };
    }

    const match = findMatch(result, step);
    const app = result.app ?? step.app ?? "the app";
    if (!absent && match !== undefined) {
      ctx.onStage?.(
        desktopStageFrame(app, result.elements ?? [], {
          verb: "wait",
          intent: stepIntent(step),
          target: { role: match.role, name: match.name },
        }),
      );
      return { ok: true, content: `Found ${targetLabel(step)} in ${app}.`, app };
    }
    if (absent && match === undefined) {
      ctx.onStage?.(desktopStageFrame(app, result.elements ?? [], { verb: "wait", intent: stepIntent(step) }));
      return { ok: true, content: `No longer found ${targetLabel(step)} in ${app}.`, app };
    }

    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) {
      return {
        ok: false,
        content: `Timed out waiting for ${targetLabel(step)}${absent ? " to disappear" : ""} in ${app}.\n\nLast screen:\n${formatScreen(result)}`,
        app,
      };
    }
    await sleep(Math.min(WAIT_POLL_MS, remaining));
  }
}

async function runPlanStep(step: DesktopPlanStep, ctx: ToolContext): Promise<{ ok: boolean; content: string; app?: string }> {
  if (step.action === "wait") return runWaitStep(step, ctx);
  if (step.action === "assert") return runAssertStep(step, ctx);

  let result: CuResult;
  switch (step.action) {
    case "focus":
      result = await runCu({ cmd: "focus_window", app: step.app, title: step.title });
      if (result.ambiguous) return { ok: false, content: result.error ?? "That matched more than one window.", app: result.app ?? step.app };
      if (!result.ok) return { ...failure(result, "Could not focus that window"), app: result.app ?? step.app };
      ctx.onStage?.(
        desktopStageFrame(result.app ?? step.app, [], {
          verb: "focus",
          intent: stepIntent(step),
        }),
      );
      return { ok: true, content: `Focused ${result.app ?? step.app}${step.title ? ` window "${step.title}"` : ""}.`, app: result.app ?? step.app };
    case "read":
      result = await runCu({ cmd: "ax_tree", app: step.app });
      if (!result.ok) return { ...failure(result, "Could not read the screen"), app: result.app ?? step.app };
      ctx.onStage?.(desktopStageFrame(result.app ?? step.app ?? "the app", result.elements ?? [], { verb: "read", intent: stepIntent(step) }));
      return { ok: true, content: formatScreen(result), app: result.app ?? step.app };
    case "close_window": {
      result = await runCu({ cmd: "close_window", app: step.app, title: step.title });
      if (result.ambiguous) return { ok: false, content: result.error ?? "That matched more than one window.", app: result.app ?? step.app };
      if (!result.ok) return { ...failure(result, "Could not close that window"), app: result.app ?? step.app };
      const app = result.app ?? step.app ?? "the frontmost app";
      const resultTitle = result.window?.title?.trim();
      const title = resultTitle && resultTitle.length > 0 ? resultTitle : step.title;
      ctx.onStage?.(desktopStageFrame(app, [], { verb: "close", intent: stepIntent(step) }));
      const target = title ? `${app} window "${title}"` : `${app} window`;
      return {
        ok: true,
        content: `Asked ${target} to close. Inspect any save or review sheet before choosing Save, Delete, or Cancel.`,
        app,
      };
    }
    case "click":
      result = await runCu({ cmd: "ax_click", role: step.role, title: step.title, app: step.app });
      if (result.ambiguous) return { ok: false, content: result.error ?? "That matched more than one element.", app: result.app ?? step.app };
      if (!result.ok) return { ...failure(result, "Could not click that"), app: result.app ?? step.app };
      if (result.target) {
        const element: DesktopElement = { role: result.target.role, name: result.target.name, depth: 0 };
        ctx.onStage?.(
          desktopStageFrame(result.app ?? step.app ?? "the app", [element], {
            verb: "click",
            intent: `Clicking ${result.target.name || result.target.role}`,
            target: { role: result.target.role, name: result.target.name },
          }),
        );
      }
      return { ok: true, content: result.acted ?? `Clicked ${step.title ?? step.role ?? "the element"}.`, app: result.app ?? step.app };
    case "type":
      result = await runCu({ cmd: "type", text: step.text });
      if (!result.ok) return { ...failure(result, "Could not type that"), app: result.app };
      return { ok: true, content: step.sensitive ? "Typed sensitive text." : "Typed text.", app: result.app };
    case "set_value":
      result = await runCu({ cmd: "ax_set_value", role: step.role, title: step.title, value: step.value, app: step.app });
      if (result.ambiguous) return { ok: false, content: result.error ?? "That matched more than one field.", app: result.app ?? step.app };
      if (!result.ok) return { ...failure(result, "Could not set that field"), app: result.app ?? step.app };
      if (result.target) {
        const element: DesktopElement = { role: result.target.role, name: result.target.name, depth: 0 };
        ctx.onStage?.(
          desktopStageFrame(result.app ?? step.app ?? "the app", [element], {
            verb: "type",
            intent: `Setting ${result.target.name || result.target.role}`,
            target: { role: result.target.role, name: result.target.name },
          }),
        );
      }
      return { ok: true, content: step.sensitive ? "Set sensitive text." : `Set ${step.title ?? step.role ?? "field"}.`, app: result.app ?? step.app };
    case "key":
      result = await runCu({ cmd: "key", key: step.key });
      if (!result.ok) return { ...failure(result, "Could not press that key"), app: result.app };
      return { ok: true, content: `Pressed ${step.key}.`, app: result.app };
    case "shortcut":
      result = await runCu({ cmd: "shortcut", modifiers: step.modifiers, key: step.key });
      if (!result.ok) return { ...failure(result, "Could not press that shortcut"), app: result.app };
      return { ok: true, content: `Pressed ${shortcutLabel(step.modifiers, step.key)}.`, app: result.app };
    case "scroll": {
      const direction = step.direction ?? "down";
      const amount = step.amount ?? 5;
      result = await runCu({ cmd: "scroll", app: step.app, direction, amount });
      if (!result.ok) return { ...failure(result, "Could not scroll the screen"), app: result.app ?? step.app };
      const app = result.app ?? step.app ?? "the frontmost app";
      ctx.onStage?.(desktopStageFrame(app, [], { verb: "scroll", intent: `Scrolling ${direction} in ${app}` }));
      return { ok: true, content: `Scrolled ${direction} in ${app}.`, app };
    }
  }
}

export const desktopExecute = defineTool({
  name: "desktop_execute",
  description:
    "Run a short, audited native Mac app plan as one consented task. Use this when several desktop_read, " +
    "desktop_focus_window, desktop_close_window, desktop_click, desktop_set_value, desktop_type, desktop_key, desktop_shortcut, desktop_scroll, and desktop_wait_for steps " +
    "belong to one user-visible intent. Include read-only assert steps to check visible text or controls before continuing. " +
    "For editable native text fields, prefer focus/read/set_value/wait over click/type when the field is visible in the accessibility tree. " +
    "Use close_window to request a native window close, then read or wait if the app asks whether to save, delete, or cancel. " +
    "It stops at the first failed step and returns per-step receipts; " +
    "native desktop actions are not generically rolled back, so choose reversible steps and explain the intent.",
  risk: "caution",
  schema: z.object({
    intent: z.string().min(3).max(240),
    steps: z.array(desktopPlanStepSchema).min(1).max(12),
  }),
  async run(args, ctx: ToolContext) {
    const receipts: Json[] = [];
    for (let i = 0; i < args.steps.length; i += 1) {
      const step = args.steps[i];
      if (step === undefined) continue;
      const result = await runPlanStep(step, ctx);
      receipts.push(receipt(i + 1, step, result.ok, result.content, result.app));
      if (!result.ok) {
        const suggestions = await collectSuggestions(result.app ?? stepApp(step));
        const suggestedActionsData = suggestions.actions.map(suggestedActionData);
        const suggestedPlansData = suggestions.plans.map(suggestedPlanData);
        const data: Json = {
          intent: args.intent,
          completedSteps: receipts,
          failedStep: i + 1,
          ...(suggestedActionsData.length > 0 ? { suggestedActions: suggestedActionsData } : {}),
          ...(suggestedPlansData.length > 0 ? { suggestedPlans: suggestedPlansData } : {}),
        };
        const suggestionText = [
          suggestedActionsSummary(suggestions.actions),
          suggestedPlansSummary(suggestions.plans),
        ].filter((line) => line.length > 0).join("\n\n");
        return {
          ok: false,
          content: `Desktop plan failed at step ${i + 1}: ${stepIntent(step)}.\n\n${result.content}${suggestionText.length > 0 ? `\n\n${suggestionText}` : ""}`,
          data,
        };
      }
    }
    const data: Json = { intent: args.intent, completedSteps: receipts };
    return {
      ok: true,
      content: `Completed desktop plan: ${args.intent}.`,
      data,
    };
  },
});
