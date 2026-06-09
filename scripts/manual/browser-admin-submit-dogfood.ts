import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { browseExecute } from "../../src/browser/execute-tool";
import { createBrowserSession } from "../../src/browser/session";

async function main(): Promise<void> {
  const ticket = `wotann-admin-dogfood-${Date.now()}`;
  const profile = await mkdtemp(join(tmpdir(), "wotann-browser-admin-dogfood-profile-"));
  const browser = createBrowserSession({
    userDataDir: profile,
    headless: process.env["WOTANN_DOGFOOD_HEADLESS"] === "1",
    allowlist: ["httpbin.org"],
  });
  try {
    const initial = await browser.read("https://httpbin.org/forms/post", { timeoutMs: 15_000 });
    const result = await browseExecute.invoke(
      {
        intent: "Submit a safe public demo admin form and verify the echoed receipt",
        pageState: initial.state,
        steps: [
          { action: "extract", kind: "forms", limit: 3 },
          {
            action: "fill_form",
            fields: [
              { role: "textbox", name: "Customer name:", text: "Wotann Dogfood", replace: true },
              { role: "textbox", name: "Telephone:", text: "5550100", replace: true },
              { role: "textbox", name: "E-mail address:", text: "wotann@example.test", replace: true },
              {
                role: "textbox",
                name: "Delivery instructions:",
                text: `Safe browser admin dogfood receipt ${ticket}`,
                replace: true,
              },
            ],
          },
          { action: "click", role: "radio", name: "Large" },
          { action: "click", role: "checkbox", name: "Extra Cheese" },
          { action: "click", role: "button", name: "Submit order" },
          { action: "wait_for", urlIncludes: "httpbin.org/post", timeoutMs: 10_000 },
          { action: "assert", expect: { text: ticket, urlIncludes: "httpbin.org/post" } },
        ],
        expect: { text: ticket, urlIncludes: "httpbin.org/post" },
      },
      { root: process.cwd(), browser },
    );
    if (!result.ok) throw new Error(result.content);
    const data = result.data as {
      readonly verified?: boolean;
      readonly url?: string;
      readonly completedActions?: number;
      readonly checks?: readonly string[];
      readonly steps?: ReadonlyArray<{ readonly action?: string; readonly ok?: boolean; readonly detail?: string | null }>;
      readonly rollback?: { readonly attempted?: boolean; readonly ok?: boolean; readonly undoneCount?: number };
    };
    console.log(JSON.stringify({
      ok: result.ok,
      verified: data.verified === true,
      receiptId: ticket,
      finalUrl: data.url,
      submittedToDemoEndpoint: data.url === "https://httpbin.org/post",
      completedActions: data.completedActions,
      checks: data.checks,
      rollback: data.rollback,
      steps: data.steps?.map((step) => ({ action: step.action, ok: step.ok, detail: step.detail })),
    }, null, 2));
  } finally {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
