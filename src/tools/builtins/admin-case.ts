import { z } from "zod";
import { defineTool } from "../define";

const caseTypeSchema = z.enum(["cancel", "refund", "dispute", "ticket", "billing", "account", "other"]);
const lineSchema = z.string().trim().min(1).max(240);
const draftSchema = z.string().trim().min(1).max(4000);
const externalActionKindSchema = z.enum([
  "submit_form",
  "send_email",
  "cancel_subscription",
  "open_dispute",
  "pay_ticket",
  "call_support",
  "upload_document",
  "other",
]);

type CaseType = z.infer<typeof caseTypeSchema>;
type ExternalActionKind = z.infer<typeof externalActionKindSchema>;

interface ExternalAction {
  readonly kind: ExternalActionKind;
  readonly label: string;
  readonly officialPath?: string;
  readonly reviewBefore?: string;
}

interface BrowserPlan {
  readonly startUrl: string;
  readonly intent: string;
  readonly steps: readonly string[];
  readonly expectedResult: string;
  readonly receiptToCapture?: string;
}

const CASE_LABELS: Record<CaseType, string> = {
  cancel: "Cancellation",
  refund: "Refund",
  dispute: "Dispute",
  ticket: "Ticket or citation",
  billing: "Billing issue",
  account: "Account issue",
  other: "Admin task",
};

const DEFAULT_STEPS: Record<CaseType, readonly string[]> = {
  cancel: [
    "Find the official cancellation path and policy terms.",
    "Gather the account identifier, plan name, renewal date, and any prior cancellation attempts.",
    "Ask before submitting the cancellation or accepting retention offers.",
  ],
  refund: [
    "Find the official refund policy and support path.",
    "Gather receipts, order numbers, delivery dates, screenshots, and prior support messages.",
    "Ask before submitting the refund request or escalating to a payment dispute.",
  ],
  dispute: [
    "Gather the charge, order, contract, policy terms, and all prior messages.",
    "Draft a short factual dispute message with the exact remedy requested.",
    "Ask before submitting a dispute, chargeback, or any legal/financial statement.",
  ],
  ticket: [
    "Capture the ticket details, deadline, location, photos, and any supporting documents.",
    "Find the official appeal or payment-review path.",
    "Ask before submitting an appeal, payment, or sworn statement.",
  ],
  billing: [
    "Find the official billing support path and relevant terms.",
    "Gather invoices, dates, amounts, plan names, screenshots, and prior support messages.",
    "Ask before submitting a billing change, cancellation, refund, or payment action.",
  ],
  account: [
    "Find the official account support or recovery path.",
    "Gather safe identifiers, screenshots, device/app state, and prior support messages.",
    "Ask before entering private values or changing account settings.",
  ],
  other: [
    "Find the official support path and policy terms.",
    "Gather evidence, dates, screenshots, and prior messages.",
    "Ask before submitting anything externally or making a hard-to-undo change.",
  ],
};

const ACTION_LABELS: Record<ExternalActionKind, string> = {
  submit_form: "Submit form",
  send_email: "Send email",
  cancel_subscription: "Cancel subscription",
  open_dispute: "Open dispute",
  pay_ticket: "Pay ticket",
  call_support: "Call support",
  upload_document: "Upload document",
  other: "External action",
};

function bulletList(items: readonly string[]): string {
  if (items.length === 0) return "- None yet";
  return items.map((item) => `- ${item}`).join("\n");
}

function checklist(items: readonly string[]): string {
  if (items.length === 0) return "- [ ] Add the next concrete step";
  return items.map((item) => `- [ ] ${item}`).join("\n");
}

function quoteBlock(text: string | undefined): string {
  const trimmed = text?.trim();
  if (!trimmed) return "> Not drafted yet.";
  return trimmed.split("\n").map((line) => `> ${line}`).join("\n");
}

function titleFor(company: string, problemType: CaseType, requestedTitle?: string): string {
  const explicit = requestedTitle?.trim();
  if (explicit) return explicit;
  return `${CASE_LABELS[problemType]} case: ${company}`;
}

function externalActionLines(actions: readonly ExternalAction[]): readonly string[] {
  if (actions.length === 0) {
    return [
      "Find the official portal, email address, or support channel before acting.",
      "Draft the request locally in this case file.",
      "Ask the user for explicit confirmation immediately before any external submit/send/cancel/dispute/pay action.",
    ];
  }
  return actions.map((action) => {
    const path = action.officialPath ? ` via ${action.officialPath}` : "";
    const review = action.reviewBefore ? ` Review first: ${action.reviewBefore}` : "";
    return `${ACTION_LABELS[action.kind]}: ${action.label}${path}.${review}`;
  });
}

function renderBrowserPlan(plan: BrowserPlan | undefined): string {
  if (plan === undefined) {
    return [
      "**Start page:** Unknown yet",
      "**Reviewed intent:** Not ready yet",
      "",
      "### Steps To Run After Approval",
      "- [ ] Open the official path.",
      "- [ ] Inspect the page and update this plan from the real form.",
      "- [ ] Ask before entering private values or submitting anything externally.",
      "",
      "**Expected proof:** Official confirmation, reference number, submitted request copy, or visible status change.",
      "**Receipt to capture:** URL, timestamp, confirmation/reference text, and any downloaded confirmation file.",
    ].join("\n");
  }
  return [
    `**Start page:** ${plan.startUrl}`,
    `**Reviewed intent:** ${plan.intent}`,
    "",
    "### Steps To Run After Approval",
    checklist(plan.steps),
    "",
    `**Expected proof:** ${plan.expectedResult}`,
    `**Receipt to capture:** ${plan.receiptToCapture ?? "URL, timestamp, confirmation/reference text, and any downloaded confirmation file."}`,
  ].join("\n");
}

function renderCase(args: {
  title: string;
  company: string;
  problemType: CaseType;
  outcome: string;
  facts: readonly string[];
  evidence: readonly string[];
  questions: readonly string[];
  deadlines: readonly string[];
  escalationPath: readonly string[];
  nextSteps: readonly string[];
  officialPath?: string;
  externalActions: readonly ExternalAction[];
  draftMessage?: string;
  browserPlan?: BrowserPlan;
}): string {
  const steps = args.nextSteps.length > 0 ? args.nextSteps : DEFAULT_STEPS[args.problemType];
  const officialPath = args.officialPath?.trim() || "Unknown yet";
  return [
    `# ${args.title}`,
    "",
    "**Status:** Draft case file. Review before Wotann submits, cancels, disputes, pays, or sends anything externally.",
    "",
    `**Organization:** ${args.company}`,
    `**Case type:** ${CASE_LABELS[args.problemType]}`,
    `**Requested outcome:** ${args.outcome}`,
    "",
    "## Known Facts",
    bulletList(args.facts),
    "",
    "## Evidence To Gather",
    checklist(args.evidence.length > 0 ? args.evidence : ["Receipt, confirmation number, invoice, or screenshot"]),
    "",
    "## Questions For You",
    checklist(args.questions),
    "",
    "## Deadlines",
    bulletList(args.deadlines),
    "",
    "## Escalation Path",
    checklist(args.escalationPath.length > 0 ? args.escalationPath : ["Official support", "Supervisor or escalation queue"]),
    "",
    "## External Submission Plan",
    `**Official path:** ${officialPath}`,
    "",
    checklist(externalActionLines(args.externalActions)),
    "",
    "## Browser Execution Plan",
    renderBrowserPlan(args.browserPlan),
    "",
    "## Submission Draft",
    quoteBlock(args.draftMessage),
    "",
    "## Next Actions",
    checklist(steps),
    "",
    "## Receipts And Outcomes",
    "- Pending",
    "",
    "## Safety Notes",
    "- Do not include passwords, one-time codes, full payment numbers, SSNs, or private keys in this case file.",
    "- Use browser or desktop tools for official pages only after the user agrees to the action.",
    "- Ask again before any external submission, cancellation, dispute, payment, booking, deletion, or legal/financial statement.",
  ].join("\n");
}

/**
 * Start an "admin slayer" case as a tangible Canvas artifact. It turns a vague adult-life task
 * (cancel this, get a refund, dispute a charge, fight a ticket) into a structured case file the agent
 * can work from with browser/desktop tools. Safe: it only creates a local, editable artifact.
 */
export const makeAdminCase = defineTool({
  name: "make_admin_case",
  description:
    "Create a structured admin case file in the Canvas for cancellations, refunds, disputes, billing " +
    "problems, account support, or tickets. Use it before operating a support portal so the facts, " +
    "evidence, questions, submission draft, browser execution plan, external action plan, escalation path, " +
    "and next actions are explicit and reviewable. Do not put passwords, one-time codes, payment numbers, " +
    "SSNs, or private keys in the case file.",
  risk: "safe",
  schema: z.object({
    title: z.string().trim().min(1).max(120).optional(),
    problemType: caseTypeSchema.default("other"),
    company: z.string().trim().min(1).max(120),
    outcome: z.string().trim().min(1).max(240),
    facts: z.array(lineSchema).min(1).max(12),
    evidence: z.array(lineSchema).max(12).default([]),
    questions: z.array(lineSchema).max(10).default([]),
    deadlines: z.array(lineSchema).max(6).default([]),
    escalationPath: z.array(lineSchema).max(8).default([]),
    nextSteps: z.array(lineSchema).max(10).default([]),
    officialPath: lineSchema.optional(),
    draftMessage: draftSchema.optional(),
    externalActions: z
      .array(z.object({
        kind: externalActionKindSchema,
        label: lineSchema,
        officialPath: lineSchema.optional(),
        reviewBefore: lineSchema.optional(),
      }))
      .max(8)
      .default([]),
    browserPlan: z
      .object({
        startUrl: z.string().trim().url().max(500),
        intent: z.string().trim().min(3).max(200),
        steps: z.array(lineSchema).min(1).max(12),
        expectedResult: lineSchema,
        receiptToCapture: lineSchema.optional(),
      })
      .optional(),
  }),
  async run(args, ctx) {
    if (!ctx.createArtifact) {
      return { ok: false, content: "Admin case files are not available here." };
    }
    const problemType: CaseType = args.problemType ?? "other";
    const evidence = args.evidence ?? [];
    const questions = args.questions ?? [];
    const deadlines = args.deadlines ?? [];
    const escalationPath = args.escalationPath ?? [];
    const nextSteps = args.nextSteps ?? [];
    const externalActions = args.externalActions ?? [];
    const title = titleFor(args.company, problemType, args.title);
    const content = renderCase({
      title,
      company: args.company,
      problemType,
      outcome: args.outcome,
      facts: args.facts,
      evidence,
      questions,
      deadlines,
      escalationPath,
      nextSteps,
      officialPath: args.officialPath,
      externalActions,
      draftMessage: args.draftMessage,
      browserPlan: args.browserPlan,
    });
    const created = await ctx.createArtifact({ type: "admin_case", title, content });
    if (!created) {
      return { ok: false, content: "The admin case file could not be created." };
    }
    return {
      ok: true,
      content:
        `Built an admin case file for ${args.company}. Review it, then I can gather evidence, draft the request, ` +
        "and use the browser with confirmation to submit or escalate.",
      data: { artifactId: created.id, type: "admin_case", problemType, company: args.company },
    };
  },
});
