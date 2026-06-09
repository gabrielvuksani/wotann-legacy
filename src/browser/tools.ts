import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import { webHost, normalizeUrl } from "./allowlist";
import {
  browseBlockedRequests,
  browseExtract,
  browseFindText,
  browseGetText,
  browseScreenshot,
  browseSwitchTab,
  browseTabs,
  browseWaitFor,
} from "./perception-tools";
import type { BrowserSession, BrowserWaitTarget, PageView } from "./session";
import {
  browserEntryNeedsSensitiveAck,
  browserSensitiveRefusal,
  shouldRedactBrowserEntry,
  type BrowserTextEntry,
} from "./sensitive";
import { parseOutline } from "./stage";
import { emitStage, formatPage } from "./tool-format";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browseSelect } from "./select-tool";
import { browseHover } from "./hover-tool";
import { browseUploadFile, resolveUploadFiles } from "./upload-tool";
import { browseDownloadFile } from "./download-tool";

export { browseSelect } from "./select-tool";
export { browseHover } from "./hover-tool";
export { browseUploadFile } from "./upload-tool";
export { browseDownloadFile } from "./download-tool";

const sensitiveField = z
  .boolean()
  .optional()
  .describe(
    "Set true only after the user explicitly approved entering a password, code, payment, identity, API key, or other private secret.",
  );

const browserExpectationSchema = z
  .object({
    text: z.string().min(1).optional().describe("Visible text that should appear after the plan runs."),
    urlIncludes: z.string().min(1).optional().describe("Substring that should appear in the final page URL."),
    role: z.string().min(1).optional().describe("Accessibility role that should exist after the plan runs."),
    name: z.string().min(1).optional().describe("Accessible name for the expected role."),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.text === undefined && value.urlIncludes === undefined && value.role === undefined && value.name === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "provide at least one verification expectation" });
    }
    if ((value.role === undefined) !== (value.name === undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "role and name must be provided together" });
    }
  });

type BrowserExpectation = z.infer<typeof browserExpectationSchema>;

/**
 * `browse_read` - the read verb: open a page in the agent's own browser and read it.
 * `safe` (no clicks, no typing). The site must be on the allowlist, enforced here in
 * deterministic code *before* navigation - so a prompt-injected model can't reach an
 * off-allowlist site.
 */
export const browseRead = defineTool({
  name: "browse_read",
  description:
    "Open a web page in your browser and read it. Returns the page title, an accessibility " +
    "outline of its headings, links, buttons, and fields, and its visible text. Read-only. " +
    "The page's site must be on the allowed-sites list.",
  risk: "safe",
  schema: z.object({ url: z.string().min(1), timeoutMs: z.number().int().min(1_000).max(30_000).optional().describe("Maximum time to wait for the page load event before snapshotting anyway.") }),
  async run(args, ctx) {
    const browser = ctx.browser;
    if (browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const url = normalizeUrl(args.url);
    const host = webHost(url);
    if (host === null) return { ok: false, content: `That doesn't look like a web address I can open: ${args.url}` };
    if (!browser.allows(url)) {
      // Off the allowlist: ask the user instead of dead-ending. On a yes the host is granted for
      // the rest of the session; the default-deny wall stays for everything else.
      const granted = ctx.confirmSiteAccess ? await ctx.confirmSiteAccess(host) : false;
      if (!granted) return { ok: false, content: `You chose not to open ${host}, so I stopped there.` };
      browser.allow(host);
    }
    const view = await browser.read(url, args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : undefined);
    emitStage(ctx, view, { verb: "read", intent: `Reading ${host}` });
    return { ok: true, content: formatPage(view), data: { url: view.url, title: view.title, pageState: view.state, loadTimedOut: view.loadTimedOut === true } };
  },
});

/**
 * `browse_click` - click an element on the current page, found by accessibility role +
 * name from the latest outline. `caution`: it changes page state, so it runs only after
 * the user confirms. Returns the resulting page so the model can verify the effect.
 */
export const browseClick = defineTool({
  name: "browse_click",
  description:
    "Click an element on the page the browser currently has open, identified by its accessibility role and " +
    "name from the latest browse_read outline (for example role 'button', name 'Sign in'). Returns the page " +
    "after the click. Requires the user's confirmation - say what you intend to click first. Pass pageState " +
    "exactly from the latest browser read/extract output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({ role: z.string().min(1), name: z.string().min(1), pageState: pageStateField }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const view = await ctx.browser.click({ role: args.role, name: args.name });
    if (view.url.startsWith("chrome-error")) {
      return {
        ok: false,
        content:
          `Clicked ${args.role} "${args.name}", but it tried to navigate to a site that is not on the ` +
          `allowed-sites list, so the navigation was blocked. Use browse_read on an allowed site to continue.`,
      };
    }
    emitStage(ctx, view, {
      verb: "click",
      intent: `Clicking "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Clicked ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state },
    };
  },
});

/**
 * `browse_type` - type text into a field on the current page, found by role + name.
 * Also `caution` (it enters data) - runs only after confirmation.
 */
export const browseType = defineTool({
  name: "browse_type",
  description:
    "Type text into a field on the page the browser currently has open, identified by its accessibility role " +
    "and name (for example role 'textbox', name 'Search'). By default it appends; set replace true when " +
    "changing a prefilled field or reusing a search box. Returns the page afterward. Requires confirmation. " +
    "Pass pageState exactly from the latest browser read/extract output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({
    role: z.string().min(1),
    name: z.string().min(1),
    text: z.string(),
    pageState: pageStateField,
    replace: z.boolean().optional().describe("Select existing field contents first, then type the new text."),
    sensitive: sensitiveField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    if (browserEntryNeedsSensitiveAck(args)) return sensitiveRefusal(args, "type into this browser field");
    const replace = args.replace === true;
    const view = await ctx.browser.type({ role: args.role, name: args.name }, args.text, { replace });
    emitStage(ctx, view, {
      verb: "type",
      intent: `${replace ? "Replacing text in" : "Typing into"} "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `${replace ? "Replaced text in" : "Typed into"} ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, replace, sensitive: shouldRedactBrowserEntry(args) },
    };
  },
});

const formFieldSchema = z.object({
  role: z.string().min(1),
  name: z.string().min(1),
  text: z.string(),
  replace: z.boolean().optional().describe("Select existing field contents first, then type the new text. Defaults to true."),
  sensitive: sensitiveField,
});

const clickStepSchema = z.object({ action: z.literal("click"), role: z.string().min(1), name: z.string().min(1) }).strict();
const hoverStepSchema = z.object({ action: z.literal("hover"), role: z.string().min(1), name: z.string().min(1) }).strict();
const typeStepSchema = z
  .object({
    action: z.literal("type"),
    role: z.string().min(1),
    name: z.string().min(1),
    text: z.string(),
    replace: z.boolean().optional().describe("Select existing field contents first, then type the new text."),
    sensitive: sensitiveField,
  })
  .strict();
const selectStepSchema = z.object({ action: z.literal("select"), role: z.string().min(1), name: z.string().min(1), option: z.string().min(1) }).strict();
const fillFormStepSchema = z.object({ action: z.literal("fill_form"), fields: z.array(formFieldSchema).min(1).max(12) }).strict();
const uploadFileStepSchema = z.object({ action: z.literal("upload_file"), role: z.string().min(1), name: z.string().min(1), paths: z.array(z.string().min(1)).min(1).max(6) }).strict();
const pressStepSchema = z.object({ action: z.literal("press"), key: z.string().min(1) }).strict();
const scrollStepSchema = z.object({ action: z.literal("scroll"), direction: z.enum(["up", "down"]).optional() }).strict();
const waitForStepSchema = z
  .object({
    action: z.literal("wait_for"),
    text: z.string().min(1).optional(),
    role: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    absent: z.boolean().optional().describe("Wait for the text or element to disappear instead of appear."),
    timeoutMs: z.number().int().min(100).max(30_000).optional(),
  })
  .strict();
const executeStepSchema = z.discriminatedUnion("action", [clickStepSchema, hoverStepSchema, typeStepSchema, selectStepSchema, fillFormStepSchema, uploadFileStepSchema, pressStepSchema, scrollStepSchema, waitForStepSchema]);
type ExecuteStep = z.infer<typeof executeStepSchema>;

function firstUnacknowledgedSensitiveEntry(entries: readonly BrowserTextEntry[]): BrowserTextEntry | undefined {
  return entries.find(browserEntryNeedsSensitiveAck);
}

function entriesForExecuteSteps(steps: readonly ExecuteStep[]): readonly BrowserTextEntry[] {
  return steps.flatMap((step) => {
    if (step.action === "type") return [{ role: step.role, name: step.name, text: step.text, sensitive: step.sensitive }];
    if (step.action === "fill_form") return step.fields.map((field) => ({ role: field.role, name: field.name, text: field.text, sensitive: field.sensitive }));
    return [];
  });
}

function sensitiveRefusal(entry: BrowserTextEntry, action: string) {
  return {
    ok: false as const,
    content: browserSensitiveRefusal(entry, action),
    data: { sensitiveRequired: true, role: entry.role ?? "", name: entry.name ?? "" },
  };
}

function stepIntent(step: ExecuteStep): string {
  switch (step.action) {
    case "click":
      return `Clicking "${step.name}"`;
    case "hover":
      return `Hovering "${step.name}"`;
    case "type":
      return `${step.replace === true ? "Replacing text in" : "Typing into"} "${step.name}"`;
    case "select":
      return `Selecting "${step.option}" in "${step.name}"`;
    case "fill_form":
      return `Filling ${step.fields.length} form ${step.fields.length === 1 ? "field" : "fields"}`;
    case "upload_file":
      return `Uploading ${step.paths.length} ${step.paths.length === 1 ? "file" : "files"} to "${step.name}"`;
    case "press":
      return `Pressing ${step.key}`;
    case "scroll":
      return `Scrolling ${step.direction ?? "down"}`;
    case "wait_for": {
      const suffix = step.absent === true ? " to disappear" : "";
      return step.text !== undefined ? `Waiting for "${step.text}"${suffix}` : `Waiting for "${step.name}"${suffix}`;
    }
  }
  return "Running browser step";
}

type PlanRollbackReceipt = {
  readonly attempted: boolean;
  readonly actionCount: number;
  readonly undoneCount: number;
  readonly ok: boolean;
  readonly url: string | null;
  readonly pageState: string | null;
  readonly error: string | null;
};

type PlanStepReceipt = {
  readonly index: number;
  readonly action: ExecuteStep["action"];
  readonly intent: string;
  readonly beforeUrl: string;
  readonly beforePageState: string;
  readonly afterUrl: string | null;
  readonly afterPageState: string | null;
  readonly ok: boolean;
  readonly error: string | null;
};

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function rollbackBrowserPlan(
  browser: BrowserSession,
  actionCount: number,
): Promise<{ readonly receipt: PlanRollbackReceipt; readonly view?: PageView }> {
  if (actionCount <= 0) {
    return { receipt: { attempted: false, actionCount: 0, undoneCount: 0, ok: true, url: null, pageState: null, error: null } };
  }

  let view: PageView | undefined;
  for (let undone = 0; undone < actionCount; undone++) {
    try {
      view = await browser.undo();
    } catch (err) {
      return {
        receipt: {
          attempted: true,
          actionCount,
          undoneCount: undone,
          ok: false,
          url: null,
          pageState: null,
          error: errorText(err),
        },
      };
    }
  }

  return {
    receipt: {
      attempted: true,
      actionCount,
      undoneCount: actionCount,
      ok: true,
      url: view?.url ?? null,
      pageState: view?.state ?? null,
      error: null,
    },
    ...(view !== undefined ? { view } : {}),
  };
}

function rollbackSummary(receipt: PlanRollbackReceipt): string {
  if (!receipt.attempted) return "Rollback: no browser action had completed yet.";
  if (receipt.ok) {
    return `Rollback: undid ${receipt.undoneCount}/${receipt.actionCount} browser actions and returned to page state ${receipt.pageState ?? "unknown"}.`;
  }
  return `Rollback failed after undoing ${receipt.undoneCount}/${receipt.actionCount} browser actions: ${receipt.error ?? "unknown error"}.`;
}

function planReceiptData(input: {
  readonly verified: boolean;
  readonly url: string;
  readonly pageState: string;
  readonly startPageState: string;
  readonly completedActions: number;
  readonly failedUrl: string | null;
  readonly failedPageState: string | null;
  readonly checks: readonly string[];
  readonly steps: readonly PlanStepReceipt[];
  readonly rollback: PlanRollbackReceipt;
}): Json {
  return {
    verified: input.verified,
    url: input.url,
    pageState: input.pageState,
    startPageState: input.startPageState,
    completedActions: input.completedActions,
    failedUrl: input.failedUrl,
    failedPageState: input.failedPageState,
    checks: [...input.checks],
    steps: input.steps.map((step) => ({
      index: step.index,
      action: step.action,
      intent: step.intent,
      beforeUrl: step.beforeUrl,
      beforePageState: step.beforePageState,
      afterUrl: step.afterUrl,
      afterPageState: step.afterPageState,
      ok: step.ok,
      error: step.error,
    })),
    rollback: {
      attempted: input.rollback.attempted,
      actionCount: input.rollback.actionCount,
      undoneCount: input.rollback.undoneCount,
      ok: input.rollback.ok,
      url: input.rollback.url,
      pageState: input.rollback.pageState,
      error: input.rollback.error,
    },
  };
}

function stepReceipt(
  index: number,
  step: ExecuteStep,
  before: PageView,
  after: PageView | null,
  ok: boolean,
  error: string | null,
): PlanStepReceipt {
  return {
    index,
    action: step.action,
    intent: stepIntent(step),
    beforeUrl: before.url,
    beforePageState: before.state,
    afterUrl: after?.url ?? null,
    afterPageState: after?.state ?? null,
    ok,
    error,
  };
}

async function runExecuteStep(root: string, browser: BrowserSession, step: ExecuteStep, onMutation: () => void): Promise<PageView> {
  switch (step.action) {
    case "click": {
      const view = await browser.click({ role: step.role, name: step.name });
      onMutation();
      return view;
    }
    case "hover":
      return browser.hover({ role: step.role, name: step.name });
    case "type": {
      const view = await browser.type({ role: step.role, name: step.name }, step.text, { replace: step.replace === true });
      onMutation();
      return view;
    }
    case "select": {
      const view = await browser.select({ role: step.role, name: step.name }, step.option);
      onMutation();
      return view;
    }
    case "fill_form": {
      let view: PageView | undefined;
      for (const field of step.fields) {
        view = await browser.type({ role: field.role, name: field.name }, field.text, { replace: field.replace !== false });
        onMutation();
      }
      if (view === undefined) throw new Error("No fields were provided.");
      return view;
    }
    case "upload_file": {
      const files = resolveUploadFiles(root, step.paths);
      if (!files.ok) throw new Error(files.content);
      const view = await browser.upload({ role: step.role, name: step.name }, files.absolute);
      onMutation();
      return view;
    }
    case "press": {
      const view = await browser.press(step.key);
      onMutation();
      return view;
    }
    case "scroll":
      return browser.scroll(step.direction ?? "down");
    case "wait_for": {
      if (step.text === undefined && (step.role === undefined || step.name === undefined)) {
        throw new Error("wait_for needs text or both role and name");
      }
      const target: BrowserWaitTarget = {
        ...(step.text !== undefined ? { text: step.text } : {}),
        ...(step.role !== undefined ? { role: step.role } : {}),
        ...(step.name !== undefined ? { name: step.name } : {}),
        ...(step.absent !== undefined ? { absent: step.absent } : {}),
        ...(step.timeoutMs !== undefined ? { timeoutMs: step.timeoutMs } : {}),
      };
      return browser.waitFor(target);
    }
  }
  throw new Error("unknown browser plan step");
}

function stepTarget(step: ExecuteStep): { readonly role: string; readonly name: string } | undefined {
  if (step.action === "click" || step.action === "hover" || step.action === "type" || step.action === "select") return { role: step.role, name: step.name };
  if (step.action === "upload_file") return { role: step.role, name: step.name };
  if (step.action === "wait_for" && step.role !== undefined && step.name !== undefined) return { role: step.role, name: step.name };
  return undefined;
}

function verifyPage(view: PageView, expect: BrowserExpectation): { readonly ok: boolean; readonly lines: readonly string[] } {
  const lines: string[] = [];
  const lowerText = view.text.toLowerCase();
  const lowerSnapshot = view.snapshot.toLowerCase();
  if (expect.text !== undefined) {
    const needle = expect.text.toLowerCase();
    lines.push(`${lowerText.includes(needle) || lowerSnapshot.includes(needle) ? "ok" : "missing"} text "${expect.text}"`);
  }
  if (expect.urlIncludes !== undefined) {
    lines.push(`${view.url.includes(expect.urlIncludes) ? "ok" : "missing"} URL contains "${expect.urlIncludes}"`);
  }
  if (expect.role !== undefined && expect.name !== undefined) {
    const role = expect.role;
    const name = expect.name;
    const found = parseOutline(view.snapshot).some(
      (el) =>
        el.role.toLowerCase() === role.toLowerCase() &&
        el.name.toLowerCase().includes(name.toLowerCase()),
    );
    lines.push(`${found ? "ok" : "missing"} ${role} "${name}"`);
  }
  return { ok: lines.every((line) => line.startsWith("ok ")), lines };
}

/**
 * `browse_fill_form` - fill several fields on the current page as one confirmed action.
 * Unlike repeated `browse_type` calls, it checks the page state once and then carries the
 * full form intent through as one audited action.
 */
export const browseFillForm = defineTool({
  name: "browse_fill_form",
  description:
    "Fill multiple fields on the page the browser currently has open, identified by accessibility role " +
    "and name from the latest outline. Each field replaces existing text by default; set replace false " +
    "for a field only when you intentionally want to append. Returns the page afterward. Requires " +
    "confirmation. Pass pageState exactly from the latest browser read/extract output; read again if " +
    "the page state changed.",
  risk: "caution",
  schema: z.object({
    fields: z.array(formFieldSchema).min(1).max(12),
    pageState: pageStateField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const blocked = firstUnacknowledgedSensitiveEntry(args.fields);
    if (blocked !== undefined) return sensitiveRefusal(blocked, "fill this browser form");

    let view: PageView | undefined;
    for (const field of args.fields) {
      const replace = field.replace !== false;
      view = await ctx.browser.type({ role: field.role, name: field.name }, field.text, { replace });
    }

    if (view === undefined) return { ok: false, content: "No fields were provided." };
    const names = args.fields.map((field) => `${field.role} "${field.name}"`);
    emitStage(ctx, view, {
      verb: "type",
      intent: `Filling ${args.fields.length} form ${args.fields.length === 1 ? "field" : "fields"}`,
    });
    return {
      ok: true,
      content: `Filled ${args.fields.length} form ${args.fields.length === 1 ? "field" : "fields"}: ${names.join(", ")}. Now on ${view.url}\n\n${formatPage(view)}`,
      data: {
        url: view.url,
        pageState: view.state,
        fields: args.fields.map((field) => ({ role: field.role, name: field.name, replace: field.replace !== false, sensitive: shouldRedactBrowserEntry(field) })),
      },
    };
  },
});

/**
 * `browse_execute` - execute a short, consented browser plan and verify the final page. This is the
 * Plan-then-Execute slice for authenticated/browser workflows: one fresh starting page, one audited plan,
 * deterministic post-checks, and the full final page for the model to inspect.
 */
export const browseExecute = defineTool({
  name: "browse_execute",
  description:
    "Execute a short browser plan on the current page, then verify the result and try to roll it back if " +
    "verification fails. Use this when a task needs " +
    "several page actions that should be confirmed together, such as filling fields, pressing Enter, and " +
    "scrolling to reveal content before waiting for a result. Requires confirmation, a plain-language " +
    "intent, a fresh pageState from the latest page read/extract output, and at least one expected final " +
    "text, URL substring, or element. " +
    "Returns per-step before/after page-state receipts.",
  risk: "caution",
  schema: z
    .object({
      intent: z.string().min(1).max(280).describe("Plain-language goal the user is confirming."),
      pageState: pageStateField,
      steps: z.array(executeStepSchema).min(1).max(8),
      expect: browserExpectationSchema,
    })
    .strict(),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const blocked = firstUnacknowledgedSensitiveEntry(entriesForExecuteSteps(args.steps));
    if (blocked !== undefined) return sensitiveRefusal(blocked, "run this browser plan");

    let view = fresh.view;
    let completedActions = 0;
    const stepReceipts: PlanStepReceipt[] = [];
    for (const [index, step] of args.steps.entries()) {
      const beforeStep = view;
      try {
        view = await runExecuteStep(ctx.root, ctx.browser, step, () => {
          completedActions += 1;
        });
      } catch (err) {
        stepReceipts.push(stepReceipt(index, step, beforeStep, null, false, errorText(err)));
        const rollback = await rollbackBrowserPlan(ctx.browser, completedActions);
        if (rollback.view !== undefined) emitStage(ctx, rollback.view, { verb: "undo", intent: "Rolling back the browser plan" });
        const finalView = rollback.view ?? view;
        return {
          ok: false,
          content:
            `Browser plan failed during ${step.action}: ${errorText(err)}\n` +
            `${rollbackSummary(rollback.receipt)}\n\n` +
            `${formatPage(finalView)}`,
          data: planReceiptData({
            verified: false,
            url: finalView.url,
            pageState: finalView.state,
            startPageState: fresh.view.state,
            completedActions,
            failedUrl: view.url,
            failedPageState: view.state,
            checks: [],
            steps: stepReceipts,
            rollback: rollback.receipt,
          }),
        };
      }
      if (view.url.startsWith("chrome-error")) {
        const failedView = view;
        stepReceipts.push(stepReceipt(index, step, beforeStep, failedView, false, "blocked navigation"));
        const rollback = await rollbackBrowserPlan(ctx.browser, completedActions);
        if (rollback.view !== undefined) emitStage(ctx, rollback.view, { verb: "undo", intent: "Rolling back the browser plan" });
        const finalView = rollback.view ?? failedView;
        return {
          ok: false,
          content:
            `The browser plan started, but the ${step.action} step tried to navigate to a site that is not on the ` +
            `allowed-sites list, so the navigation was blocked. ${rollbackSummary(rollback.receipt)}\n\n` +
            `${formatPage(finalView)}`,
          data: planReceiptData({
            verified: false,
            url: finalView.url,
            pageState: finalView.state,
            startPageState: fresh.view.state,
            completedActions,
            failedUrl: failedView.url,
            failedPageState: failedView.state,
            checks: [],
            steps: stepReceipts,
            rollback: rollback.receipt,
          }),
        };
      }
      stepReceipts.push(stepReceipt(index, step, beforeStep, view, true, null));
      const target = stepTarget(step);
      emitStage(ctx, view, {
        verb: step.action === "fill_form" ? "type" : step.action === "upload_file" ? "upload" : step.action,
        intent: stepIntent(step),
        ...(target !== undefined ? { target } : {}),
      });
    }

    const verified = verifyPage(view, args.expect);
    const summary = verified.ok ? "Verification passed" : "Verification failed";
    if (!verified.ok) {
      const failedView = view;
      const rollback = await rollbackBrowserPlan(ctx.browser, completedActions);
      if (rollback.view !== undefined) emitStage(ctx, rollback.view, { verb: "undo", intent: "Rolling back the browser plan" });
      const finalView = rollback.view ?? failedView;
      return {
        ok: false,
        content:
          `${summary} after browser plan: ${args.intent}\n` +
          `${verified.lines.map((line) => `- ${line}`).join("\n")}\n` +
          `${rollbackSummary(rollback.receipt)}\n\n` +
          `${formatPage(finalView)}`,
        data: planReceiptData({
          verified: false,
          url: finalView.url,
          pageState: finalView.state,
          startPageState: fresh.view.state,
          completedActions,
          failedUrl: failedView.url,
          failedPageState: failedView.state,
          checks: [...verified.lines],
          steps: stepReceipts,
          rollback: rollback.receipt,
        }),
      };
    }
    return {
      ok: true,
      content:
        `${summary} after browser plan: ${args.intent}\n` +
        `${verified.lines.map((line) => `- ${line}`).join("\n")}\n\n` +
        `${formatPage(view)}`,
      data: planReceiptData({
        verified: true,
        url: view.url,
        pageState: view.state,
        startPageState: fresh.view.state,
        completedActions,
        failedUrl: null,
        failedPageState: null,
        checks: [...verified.lines],
        steps: stepReceipts,
        rollback: { attempted: false, actionCount: completedActions, undoneCount: 0, ok: true, url: null, pageState: null, error: null },
      }),
    };
  },
});

/**
 * `browse_press` - press a single key on the current page. The everyday use is Enter to
 * submit a search or form after `browse_type` (many forms have no clickable button). Also
 * `caution` (it can submit/navigate) - runs only after confirmation.
 */
export const browsePress = defineTool({
  name: "browse_press",
  description:
    "Press a single key on the page the browser currently has open - most often Enter to submit a search " +
    "or form after browse_type. Supported keys: Enter, Tab, Escape, Backspace, ArrowDown, ArrowUp. Returns " +
    "the page afterward. Requires confirmation. Pass pageState exactly from the latest browser read/extract " +
    "output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({ key: z.string().min(1), pageState: pageStateField }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const view = await ctx.browser.press(args.key);
    emitStage(ctx, view, { verb: "press", intent: `Pressing ${args.key}` });
    return {
      ok: true,
      content: `Pressed ${args.key}. Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state },
    };
  },
});

/**
 * `browse_scroll` - scroll the current page to reveal or load more content (infinite feeds,
 * lazy images). `safe`: it changes only what's visible/loaded, not any state, so no confirmation.
 */
export const browseScroll = defineTool({
  name: "browse_scroll",
  description:
    "Scroll the page the browser currently has open to reveal or load more content (for example an " +
    "infinite-scroll feed). Direction is 'down' (default) or 'up'. Read-only; returns the page afterward.",
  risk: "safe",
  schema: z.object({ direction: z.enum(["up", "down"]).optional() }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const direction = args.direction ?? "down";
    const view = await ctx.browser.scroll(direction);
    emitStage(ctx, view, { verb: "scroll", intent: `Scrolling ${direction}` });
    return { ok: true, content: `Scrolled ${direction}.\n\n${formatPage(view)}`, data: { url: view.url, pageState: view.state } };
  },
});

/**
 * `browse_back` - go back to the previous page (undo the last navigation). `safe`: it's the
 * browser's own back button, the natural undo for a wrong turn while browsing.
 */
export const browseBack = defineTool({
  name: "browse_back",
  description: "Go back to the previous page in the browser (undo the last navigation). Returns the page afterward.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.back();
    emitStage(ctx, view, { verb: "back", intent: "Going back" });
    return { ok: true, content: `Went back. Now on ${view.url}\n\n${formatPage(view)}`, data: { url: view.url, pageState: view.state } };
  },
});

/** `browse_undo` is browser-level undo only; it cannot reverse server-side submissions. */
export const browseUndo = defineTool({
  name: "browse_undo",
  description:
    "Return to the page URL from before the last click, type, select, upload, download, or key press. " +
    "May clear unsubmitted form state or undo wrong navigation, but cannot delete server-side submissions or website records.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.undo();
    emitStage(ctx, view, { verb: "undo", intent: "Undoing the last action" });
    const content = `Returned the browser to the page from before the last action. Now on ${view.url}\nNote: this only restores browser page state; it does not delete or reverse server-side changes.\n\n${formatPage(view)}`;
    const data = { url: view.url, pageState: view.state, undoScope: "browser_page_state", serverSideEffectsReversed: false };
    return { ok: true, content, data };
  },
});

/** The browser toolset: read/scroll/back/undo (safe) + click/type/press (caution, behind the consent gate). */
export function browserTools(): readonly RegisteredTool[] {
  return [
    browseRead,
    browseGetText,
    browseFindText,
    browseWaitFor,
    browseExtract,
    browseTabs,
    browseSwitchTab,
    browseBlockedRequests,
    browseScreenshot,
    browseHover,
    browseClick,
    browseType,
    browseSelect,
    browseUploadFile,
    browseDownloadFile,
    browseFillForm,
    browseExecute,
    browsePress,
    browseScroll,
    browseBack,
    browseUndo,
  ];
}
