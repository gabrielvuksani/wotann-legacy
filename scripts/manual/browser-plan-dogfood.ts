import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBrowserSession } from "../../src/browser/session";
import { browseExecute } from "../../src/browser/execute-tool";

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Wotann Browser Dogfood</title>
  </head>
  <body style="font-family: system-ui, sans-serif; max-width: 720px; margin: 3rem auto;">
    <h1>Browser dogfood</h1>
    <form aria-label="Route wait form">
      <label>
        Query
        <input aria-label="Dogfood query" name="q" autocomplete="off">
      </label>
    </form>
    <main id="result" aria-live="polite"></main>
    <script>
      document.querySelector("form").addEventListener("submit", function (event) {
        event.preventDefault();
        const query = document.querySelector("input").value;
        history.pushState({}, "", "#done");
        document.querySelector("#result").innerHTML =
          "<h2>Done</h2><p>Result: " + query + " route wait passed.</p>";
      });
    </script>
  </body>
</html>`;

async function main(): Promise<void> {
  const profile = await mkdtemp(join(tmpdir(), "wotann-browser-dogfood-profile-"));
  const browser = createBrowserSession({
    userDataDir: profile,
    headless: process.env["WOTANN_DOGFOOD_HEADLESS"] === "1",
    allowlist: [],
  });
  try {
    const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    const initial = await browser.read(url);
    const result = await browseExecute.invoke(
      {
        intent: "Exercise browser plan URL waits on a self-contained page",
        pageState: initial.state,
        steps: [
          { action: "type", role: "textbox", name: "Dogfood query", text: "wotann", replace: true },
          { action: "press", key: "Enter" },
          { action: "wait_for", urlIncludes: "#done", timeoutMs: 2_000 },
          { action: "extract", kind: "headings", limit: 5 },
          { action: "assert", expect: { text: "Result: wotann route wait passed.", urlIncludes: "#done" } },
        ],
        expect: { text: "Result: wotann route wait passed.", urlIncludes: "#done" },
      },
      { root: process.cwd(), browser },
    );
    if (!result.ok) throw new Error(result.content);
    const data = result.data as {
      readonly url?: string;
      readonly completedActions?: number;
      readonly steps?: ReadonlyArray<{ readonly action?: string; readonly ok?: boolean; readonly detail?: string | null }>;
    };
    console.log(JSON.stringify({
      ok: result.ok,
      urlIncludesDone: data.url?.includes("#done") ?? false,
      completedActions: data.completedActions,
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
