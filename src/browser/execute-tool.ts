import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { BlockedRequest, BrowserSession, BrowserWaitTarget, PageView } from "./session";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { parseOutline } from "./stage";
import { browserTrustData, emitStage, formatPage } from "./tool-format";
import { resolveUploadFiles } from "./upload-tool";
import {
  browserEntryNeedsSensitiveAck,
  browserSensitiveRefusal,
  type BrowserTextEntry,
} from "./sensitive";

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
const extractStepSchema = z
  .object({
    action: z.literal("extract"),
    kind: z.enum(["links", "headings", "buttons", "fields", "forms", "tables", "lists"]),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();
const assertStepSchema = z.object({ action: z.literal("assert"), expect: browserExpectationSchema }).strict();
const pressStepSchema = z.object({ action: z.literal("press"), key: z.string().min(1) }).strict();
const scrollStepSchema = z.object({ action: z.literal("scroll"), direction: z.enum(["up", "down"]).optional() }).strict();
const waitForStepSchema = z
  .object({
    action: z.literal("wait_for"),
    text: z.string().min(1).optional(),
    urlIncludes: z.string().min(1).optional().describe("Substring that should appear in the current page URL."),
    role: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    absent: z.boolean().optional().describe("Wait for the text or element to disappear instead of appear."),
    timeoutMs: z.number().int().min(100).max(30_000).optional(),
  })
  .strict();
const executeStepSchema = z.discriminatedUnion("action", [
  clickStepSchema,
  hoverStepSchema,
  typeStepSchema,
  selectStepSchema,
  fillFormStepSchema,
  uploadFileStepSchema,
  extractStepSchema,
  assertStepSchema,
  pressStepSchema,
  scrollStepSchema,
  waitForStepSchema,
]);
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
    case "extract":
      return `Extracting ${step.kind}`;
    case "assert":
      return "Checking the page";
    case "press":
      return `Pressing ${step.key}`;
    case "scroll":
      return `Scrolling ${step.direction ?? "down"}`;
    case "wait_for": {
      const suffix = step.absent === true ? " to disappear" : "";
      if (step.text !== undefined) return `Waiting for "${step.text}"${suffix}`;
      if (step.urlIncludes !== undefined) return `Waiting for URL "${step.urlIncludes}"${suffix}`;
      return `Waiting for "${step.name}"${suffix}`;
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
  readonly detail: string | null;
};

type PlanBlockedHostReceipt = {
  readonly host: string;
  readonly count: number;
  readonly urlCount: number;
  readonly latestUrl: string;
  readonly reasons: readonly string[];
};

class BrowserPlanStepError extends Error {
  readonly view: PageView | null;
  readonly detail: string | null;

  constructor(message: string, view?: PageView, detail?: string) {
    super(message);
    this.view = view ?? null;
    this.detail = detail ?? null;
  }
}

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
  readonly blockedHosts: readonly PlanBlockedHostReceipt[];
  readonly rollback: PlanRollbackReceipt;
  readonly promptInjectionWarnings?: readonly string[];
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
    ...(input.promptInjectionWarnings !== undefined ? { promptInjectionWarnings: [...input.promptInjectionWarnings] } : {}),
    blockedHosts: input.blockedHosts.map((host) => ({
      host: host.host,
      count: host.count,
      urlCount: host.urlCount,
      latestUrl: host.latestUrl,
      reasons: [...host.reasons],
    })),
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
      detail: step.detail,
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

function blockedHostReceipts(blocked: readonly BlockedRequest[], limit = 4): readonly PlanBlockedHostReceipt[] {
  const byHost = new Map<string, {
    count: number;
    urls: Set<string>;
    reasons: Set<string>;
    latestUrl: string;
    latestSeenAt: string;
  }>();
  for (const row of blocked) {
    const host = row.host || "(unknown)";
    const current = byHost.get(host);
    const latestSeenAt = row.lastSeenAt ?? "";
    if (current === undefined) {
      byHost.set(host, {
        count: row.count,
        urls: new Set([row.url]),
        reasons: new Set(row.reason !== undefined ? [row.reason] : []),
        latestUrl: row.url,
        latestSeenAt,
      });
      continue;
    }
    current.count += row.count;
    current.urls.add(row.url);
    if (row.reason !== undefined) current.reasons.add(row.reason);
    if (latestSeenAt >= current.latestSeenAt) {
      current.latestSeenAt = latestSeenAt;
      current.latestUrl = row.url;
    }
  }
  return [...byHost.entries()]
    .map(([host, value]) => ({
      host,
      count: value.count,
      urlCount: value.urls.size,
      latestUrl: value.latestUrl,
      reasons: [...value.reasons].sort(),
      latestSeenAt: value.latestSeenAt,
    }))
    .sort((a, b) => b.latestSeenAt.localeCompare(a.latestSeenAt) || b.count - a.count || a.host.localeCompare(b.host))
    .slice(0, limit)
    .map(({ latestSeenAt: _latestSeenAt, ...host }) => host);
}

function browserBlockedRequests(browser: BrowserSession): readonly BlockedRequest[] {
  const maybeBrowser = browser as BrowserSession & { blockedRequests?: unknown };
  return typeof maybeBrowser.blockedRequests === "function" ? maybeBrowser.blockedRequests() : [];
}

function stepReceipt(
  index: number,
  step: ExecuteStep,
  before: PageView,
  after: PageView | null,
  ok: boolean,
  error: string | null,
  detail: string | null = null,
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
    detail,
  };
}

function extractPreview(items: readonly Record<string, string>[]): string {
  if (items.length === 0) return "none found";
  return (
    items
      .slice(0, 3)
      .map((item) => Object.values(item).filter((value) => value.length > 0).join(" | "))
      .filter((line) => line.length > 0)
      .map((line) => (line.length > 120 ? `${line.slice(0, 120)}...` : line))
      .join("; ") || `${items.length} items`
  );
}

function waitForDetail(step: Extract<ExecuteStep, { action: "wait_for" }>): string {
  const suffix = step.absent === true ? "disappeared" : "appeared";
  if (step.text !== undefined) return `Waited until text "${step.text}" ${suffix}`;
  if (step.urlIncludes !== undefined) return `Waited until URL containing "${step.urlIncludes}" ${suffix}`;
  return `Waited until ${step.role ?? "element"} "${step.name ?? ""}" ${suffix}`;
}

async function runExecuteStep(
  root: string,
  browser: BrowserSession,
  step: ExecuteStep,
  onMutation: () => void,
): Promise<{ readonly view: PageView; readonly detail?: string }> {
  switch (step.action) {
    case "click": {
      const view = await browser.click({ role: step.role, name: step.name });
      onMutation();
      return { view };
    }
    case "hover":
      return { view: await browser.hover({ role: step.role, name: step.name }) };
    case "type": {
      const view = await browser.type({ role: step.role, name: step.name }, step.text, { replace: step.replace === true });
      onMutation();
      return { view };
    }
    case "select": {
      const view = await browser.select({ role: step.role, name: step.name }, step.option);
      onMutation();
      return { view };
    }
    case "fill_form": {
      let view: PageView | undefined;
      for (const field of step.fields) {
        view = await browser.type({ role: field.role, name: field.name }, field.text, { replace: field.replace !== false });
        onMutation();
      }
      if (view === undefined) throw new Error("No fields were provided.");
      return { view };
    }
    case "upload_file": {
      const files = resolveUploadFiles(root, step.paths);
      if (!files.ok) throw new Error(files.content);
      const view = await browser.upload({ role: step.role, name: step.name }, files.absolute);
      onMutation();
      return { view };
    }
    case "extract": {
      const result = await browser.extract(step.kind, step.limit ?? 30);
      const view = await browser.currentPage();
      return { view, detail: `Extracted ${result.items.length} ${result.kind}: ${extractPreview(result.items)}` };
    }
    case "assert": {
      const view = await browser.currentPage();
      const verified = verifyPage(view, step.expect);
      const detail = verified.lines.join("; ");
      if (!verified.ok) throw new BrowserPlanStepError(`assert failed: ${detail}`, view, detail);
      return { view, detail };
    }
    case "press": {
      const view = await browser.press(step.key);
      onMutation();
      return { view };
    }
    case "scroll":
      return { view: await browser.scroll(step.direction ?? "down") };
    case "wait_for": {
      if (step.text === undefined && step.urlIncludes === undefined && (step.role === undefined || step.name === undefined)) {
        throw new Error("wait_for needs text, urlIncludes, or both role and name");
      }
      const target: BrowserWaitTarget = {
        ...(step.text !== undefined ? { text: step.text } : {}),
        ...(step.urlIncludes !== undefined ? { urlIncludes: step.urlIncludes } : {}),
        ...(step.role !== undefined ? { role: step.role } : {}),
        ...(step.name !== undefined ? { name: step.name } : {}),
        ...(step.absent !== undefined ? { absent: step.absent } : {}),
        ...(step.timeoutMs !== undefined ? { timeoutMs: step.timeoutMs } : {}),
      };
      return { view: await browser.waitFor(target), detail: waitForDetail(step) };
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
 * `browse_execute` - execute a short, consented browser plan and verify the final page. This is the
 * "one reviewed browser task" path for multi-step work such as search forms, filters, and login-less
 * flows where several clicks/keystrokes should be approved and audited together.
 */
export const browseExecute = defineTool({
  name: "browse_execute",
  description:
    "Run a short browser plan on the page currently open, after the user confirms it. Use this for " +
    "several page actions that should be confirmed together, such as filling fields, pressing Enter, and " +
    "scrolling to reveal content before waiting for a result. Requires confirmation, a plain-language " +
    "intent, a fresh pageState from the latest page read/extract output, and at least one expected final " +
    "text, URL substring, or element. Steps can also extract structured page evidence or assert an " +
    "intermediate condition before continuing. " +
    "Returns per-step before/after page-state receipts.",
  risk: "caution",
  schema: z
    .object({
      intent: z.string().min(3).max(200).describe("Plain-language description of the browser task the user is approving."),
      pageState: pageStateField,
      steps: z.array(executeStepSchema).min(1).max(16),
      expect: browserExpectationSchema,
    })
    .strict(),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const browser = ctx.browser;
    const sensitiveEntry = firstUnacknowledgedSensitiveEntry(entriesForExecuteSteps(args.steps));
    if (sensitiveEntry !== undefined) return sensitiveRefusal(sensitiveEntry, `run the browser plan "${args.intent}"`);
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;

    let view = fresh.view;
    let completedActions = 0;
    const stepReceipts: PlanStepReceipt[] = [];
    const receiptBlockedHosts = () => blockedHostReceipts(browserBlockedRequests(browser));
    for (const [index, step] of args.steps.entries()) {
      const beforeStep = view;
      try {
        const result = await runExecuteStep(ctx.root, ctx.browser, step, () => {
          completedActions += 1;
        });
        view = result.view;
        stepReceipts.push(stepReceipt(index, step, beforeStep, view, true, null, result.detail ?? null));
      } catch (err) {
        const stepError = err instanceof BrowserPlanStepError ? err : null;
        const failedView = stepError?.view ?? null;
        stepReceipts.push(stepReceipt(index, step, beforeStep, failedView, false, errorText(err), stepError?.detail ?? null));
        const rollback = await rollbackBrowserPlan(ctx.browser, completedActions);
        if (rollback.view !== undefined) emitStage(ctx, rollback.view, { verb: "undo", intent: "Rolling back the browser plan" });
        const finalView = rollback.view ?? failedView ?? view;
        return {
          ok: false,
          content:
            `Browser plan failed during ${step.action}: ${errorText(err)}. ` +
            `${rollbackSummary(rollback.receipt)}\n\n` +
            formatPage(finalView),
          data: planReceiptData({
            verified: false,
            url: finalView.url,
            pageState: finalView.state,
            startPageState: fresh.view.state,
            completedActions,
            failedUrl: (failedView ?? view).url,
            failedPageState: (failedView ?? view).state,
            checks: [],
            steps: stepReceipts,
            blockedHosts: receiptBlockedHosts(),
            rollback: rollback.receipt,
            ...browserTrustData(finalView),
          }),
        };
      }
      if (view.url.startsWith("chrome-error")) {
        const failedView = view;
        stepReceipts[stepReceipts.length - 1] = stepReceipt(index, step, beforeStep, failedView, false, "blocked navigation");
        const rollback = await rollbackBrowserPlan(ctx.browser, completedActions);
        if (rollback.view !== undefined) emitStage(ctx, rollback.view, { verb: "undo", intent: "Rolling back the browser plan" });
        const finalView = rollback.view ?? failedView;
        return {
          ok: false,
          content:
            `Browser plan step ${index + 1} (${step.action}) tried to navigate to a site that is not on the ` +
            `allowed-sites list, so the navigation was blocked. ${rollbackSummary(rollback.receipt)}\n\n` +
            formatPage(finalView),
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
            blockedHosts: receiptBlockedHosts(),
            rollback: rollback.receipt,
            ...browserTrustData(finalView),
          }),
        };
      }
      const target = stepTarget(step);
      emitStage(ctx, view, {
        verb: step.action === "fill_form" ? "type" : step.action === "upload_file" ? "upload" : step.action === "assert" ? "check" : step.action,
        intent: stepIntent(step),
        ...(target !== undefined ? { target } : {}),
      });
    }

    const verified = verifyPage(view, args.expect);
    if (!verified.ok) {
      const failedView = view;
      const rollback = await rollbackBrowserPlan(ctx.browser, completedActions);
      if (rollback.view !== undefined) emitStage(ctx, rollback.view, { verb: "undo", intent: "Rolling back the browser plan" });
      const finalView = rollback.view ?? failedView;
      return {
        ok: false,
        content:
          `Verification failed for browser plan "${args.intent}":\n` +
          verified.lines.map((line) => `- ${line}`).join("\n") +
          `\n${rollbackSummary(rollback.receipt)}\n\n` +
          formatPage(finalView),
        data: planReceiptData({
          verified: false,
          url: finalView.url,
          pageState: finalView.state,
          startPageState: fresh.view.state,
          completedActions,
          failedUrl: failedView.url,
          failedPageState: failedView.state,
          checks: verified.lines,
          steps: stepReceipts,
          blockedHosts: receiptBlockedHosts(),
          rollback: rollback.receipt,
          ...browserTrustData(finalView),
        }),
      };
    }
    return {
      ok: true,
      content:
        `Verification passed for browser plan "${args.intent}":\n` +
        verified.lines.map((line) => `- ${line}`).join("\n") +
        `\n\n${formatPage(view)}`,
      data: planReceiptData({
        verified: true,
        url: view.url,
        pageState: view.state,
        startPageState: fresh.view.state,
        completedActions,
        failedUrl: null,
        failedPageState: null,
        checks: verified.lines,
        steps: stepReceipts,
        blockedHosts: receiptBlockedHosts(),
        rollback: { attempted: false, actionCount: completedActions, undoneCount: 0, ok: true, url: null, pageState: null, error: null },
        ...browserTrustData(view),
      }),
    };
  },
});
