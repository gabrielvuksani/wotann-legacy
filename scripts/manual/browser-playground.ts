// Manual browser-test playground. NOT part of the build/tests - a watchable fixture for
// dogfooding the agent's browser on a controlled page that exercises every capability,
// including the ones real allowlisted sites can't easily reproduce (cross-origin iframes,
// new-tab navigation). Run it, then paste one of the printed `bun run cli` commands into
// another terminal and WATCH the real Chrome window the agent drives.
//
//   bun run scripts/manual/browser-playground.ts        (Ctrl-C to stop)
//
// It serves on 127.0.0.1; the embedded iframe is addressed as `localhost` so it is a genuine
// cross-origin (out-of-process) frame - which is why the allowlist below names both.

let port = 0;

/** Escape reflected text before it goes into HTML (good practice even for a local fixture). */
const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

const page = (): string =>
  `<!doctype html><html><head><title>Agent Playground</title></head><body style="font-family:sans-serif;max-width:720px;margin:2rem auto">
    <h1>Agent Playground</h1>

    <h2>1. Type + Enter (no submit button)</h2>
    <form action="/results" method="GET"><input name="q" type="text" aria-label="Playground search" placeholder="search..."></form>

    <h2>2. A new tab (target=_blank)</h2>
    <a id="newtab" href="http://127.0.0.1:${port}/second" target="_blank">Open the second tab</a>

    <h2>3. A cross-origin embedded widget (out-of-process iframe)</h2>
    <iframe src="http://localhost:${port}/widget" width="420" height="120" style="border:1px solid #ccc"></iframe>

    <h2>4. Click + back</h2>
    <a id="article" href="/article">Read the article</a>

    <h2>5. Lazy content (appears on scroll)</h2>
    <div style="height:1400px;color:#aaa">↓ scroll down ↓</div>
    <div id="lazy"></div>
    <script>
      addEventListener('scroll', function () {
        if (scrollY > 200 && !document.getElementById('lazy').textContent) {
          document.getElementById('lazy').textContent = 'LAZY CONTENT LOADED - this text was injected after you scrolled.';
        }
      });
    </script>
  </body></html>`;

// A FIXED port so the printed commands are stable copy-paste (no substitution). Override with
// PLAYGROUND_PORT=<n> if 7878 is taken.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env["PLAYGROUND_PORT"] ?? 7878),
  fetch(req) {
    const u = new URL(req.url);
    switch (u.pathname) {
      case "/widget-clicked":
        return new Response("ok"); // the button also flips to "clicked!" so the agent can see it worked
      case "/widget":
        return new Response(
          `<!doctype html><title>Widget</title><body style="font-family:sans-serif">
            <h2>Embedded Widget</h2>
            <button aria-label="Widget button" onclick="fetch('/widget-clicked');this.textContent='clicked!'">Click me inside the iframe</button>
          </body>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      case "/results":
        return new Response(
          `<!doctype html><title>Results</title><body style="font-family:sans-serif"><h1>Results</h1><p>You searched for: <b>${esc(u.searchParams.get("q") ?? "")}</b></p></body>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      case "/second":
        return new Response(`<!doctype html><title>Second Tab</title><body style="font-family:sans-serif"><h1>The Second Tab</h1><p>You followed a new-tab link.</p></body>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      case "/article":
        return new Response(`<!doctype html><title>Article</title><body style="font-family:sans-serif"><h1>The Article</h1><p>${"This is the article body. ".repeat(60)}</p></body>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      default:
        return new Response(page(), { headers: { "content-type": "text/html; charset=utf-8" } });
    }
  },
});
port = server.port ?? 7878;

const base = `http://127.0.0.1:${port}/`;
const env = `AGENT_BROWSER_ALLOWLIST="127.0.0.1,localhost"`;
console.log(`
Playground live at ${base}   (Ctrl-C to stop)

In ANOTHER terminal, run any of these and WATCH the Chrome window the agent opens:

  # perceive the page AND the cross-origin iframe in one read
  ${env} bun run cli "Open ${base} and tell me everything on it, including anything inside embedded frames."

  # type + Enter (the form has no submit button)
  ${env} bun run cli "On ${base}, search the playground for 'hello world' and tell me what the results page says."

  # multi-tab: follow a _blank link
  ${env} bun run cli "On ${base}, click the link that opens a new tab, then tell me the heading on the new tab."

  # act INSIDE the cross-origin iframe
  ${env} bun run cli "On ${base}, click the button inside the embedded widget."

  # scroll for lazy content, then undo / go back as you like
  ${env} bun run cli "On ${base}, scroll down and tell me what new content appears."

Then audit + verify what it did:
  bun run cli --activity            # the record of everything it just did
  # (each tool-using turn also prints a ✓/⚠/✗ Verify line automatically)
`);
