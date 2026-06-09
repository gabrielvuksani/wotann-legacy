import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { browseExecute } from "../../src/browser/execute-tool";
import { createBrowserSession } from "../../src/browser/session";

async function main(): Promise<void> {
  const profile = await mkdtemp(join(tmpdir(), "wotann-browser-real-dogfood-profile-"));
  const browser = createBrowserSession({
    userDataDir: profile,
    headless: process.env["WOTANN_DOGFOOD_HEADLESS"] === "1",
    allowlist: ["example.com", "iana.org"],
  });
  try {
    const initial = await browser.read("https://example.com/", { timeoutMs: 15_000 });
    const result = await browseExecute.invoke(
      {
        intent: "Dogfood a real public-site browser plan with navigation evidence",
        pageState: initial.state,
        steps: [
          { action: "click", role: "link", name: "Learn more" },
          { action: "wait_for", urlIncludes: "iana.org/help/example-domains", timeoutMs: 10_000 },
          { action: "extract", kind: "headings", limit: 8 },
          { action: "assert", expect: { text: "IANA-managed Reserved Domains", urlIncludes: "iana.org/help/example-domains" } },
        ],
        expect: { text: "IANA-managed Reserved Domains", urlIncludes: "iana.org/help/example-domains" },
      },
      { root: process.cwd(), browser },
    );
    if (!result.ok) throw new Error(result.content);
    const data = result.data as {
      readonly url?: string;
      readonly completedActions?: number;
      readonly steps?: ReadonlyArray<{ readonly action?: string; readonly ok?: boolean; readonly detail?: string | null }>;
      readonly rollback?: { readonly attempted?: boolean; readonly ok?: boolean; readonly undoneCount?: number };
    };
    console.log(JSON.stringify({
      ok: result.ok,
      finalUrl: data.url,
      reachedIana: data.url?.includes("iana.org/help/example-domains") ?? false,
      completedActions: data.completedActions,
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
