import { mkdirSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { CdpClient } from "./cdp";
import type { RawSocket } from "./cdp";
import { formatAxTree } from "./perception";
import type { AxNode } from "./perception";

/** What `browse_read` returns: the page, perceived structurally + as text. */
export interface PageView {
  readonly url: string;
  readonly title: string;
  readonly snapshot: string; // compact accessibility outline
  readonly text: string; // visible text
}

/** The browser capability the shell hands to tools. Stateful I/O — lives outside core. */
export interface BrowserSession {
  /** Navigate to a URL (allowlist is enforced by the caller) and read the page. */
  read(url: string): Promise<PageView>;
  /** Stop the browser (kills the Chrome subprocess). */
  close(): Promise<void>;
}

export interface BrowserOptions {
  /** Dedicated profile dir — its own logins, never the user's real Chrome profile. */
  readonly userDataDir: string;
  readonly chromePath?: string;
  /** Headless hides the window; default is headed (watchable). Tests use headless. */
  readonly headless?: boolean;
}

const CHROME_CANDIDATES: readonly string[] = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/** Locate a Chrome/Chromium binary; an explicit override wins. */
export function findChrome(override?: string): string | null {
  if (override !== undefined && override.length > 0 && existsSync(override)) return override;
  return CHROME_CANDIDATES.find((p) => existsSync(p)) ?? null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Create a lazy browser session: Chrome is only spawned on the first `read`. It runs
 * in its own dedicated profile (`userDataDir`), driven over raw CDP (the proven
 * zero-dependency path: spawn with `--remote-debugging-port=0`, read the chosen port
 * from DevToolsActivePort, connect over Bun's WebSocket).
 */
export function createBrowserSession(opts: BrowserOptions): BrowserSession {
  let proc: Bun.Subprocess | null = null;
  let client: CdpClient | null = null;
  let pageSession: string | null = null;

  const adapt = (ws: WebSocket): RawSocket => ({ send: (s) => ws.send(s), close: () => ws.close() });

  /** Connect to the CDP WebSocket, retrying — DevToolsActivePort appears slightly before the ws server is ready. */
  async function connectWebSocket(url: string): Promise<WebSocket> {
    let lastErr: Error | null = null;
    for (let i = 0; i < 25; i++) {
      const ws = new WebSocket(url);
      try {
        await new Promise<void>((resolve, reject) => {
          ws.onopen = () => resolve();
          ws.onerror = () => reject(new Error("connect failed"));
        });
        return ws;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        await sleep(150);
      }
    }
    throw lastErr ?? new Error("could not connect to Chrome over CDP");
  }

  async function launch(): Promise<void> {
    const chrome = findChrome(opts.chromePath);
    if (chrome === null) {
      throw new Error("Google Chrome was not found. Install Chrome, or set AGENT_CHROME_PATH.");
    }
    mkdirSync(opts.userDataDir, { recursive: true });
    // A reused profile may still hold a DevToolsActivePort from a previous (killed)
    // run, pointing at a now-dead port. Remove it so the poll below waits for THIS
    // Chrome to publish its fresh port instead of connecting to the stale one.
    try {
      unlinkSync(join(opts.userDataDir, "DevToolsActivePort"));
    } catch {
      /* no stale file — fine */
    }
    const p = Bun.spawn(
      [
        chrome,
        ...(opts.headless === true ? ["--headless=new"] : []),
        "--remote-debugging-port=0",
        `--user-data-dir=${opts.userDataDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "about:blank",
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    proc = p;
    try {
      // Chrome writes its chosen port + ws path to DevToolsActivePort once it's ready.
      const portFile = join(opts.userDataDir, "DevToolsActivePort");
      let port = "";
      let wsPath = "";
      for (let i = 0; i < 100; i++) {
        if (existsSync(portFile)) {
          const parts = readFileSync(portFile, "utf8").split("\n");
          port = parts[0] ?? "";
          wsPath = parts[1] ?? "";
          if (port.length > 0) break;
        }
        await sleep(100);
      }
      if (port.length === 0) throw new Error("Chrome did not expose a DevTools port in time.");

      const ws = await connectWebSocket(`ws://127.0.0.1:${port}${wsPath}`);
      const c = new CdpClient(adapt(ws));
      ws.onmessage = (e: MessageEvent) => c.receive(String(e.data));
      ws.onclose = () => c.fail(new Error("Chrome closed the connection"));
      client = c;

      const target = await c.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
      const attached = await c.send<{ sessionId: string }>("Target.attachToTarget", {
        targetId: target.targetId,
        flatten: true,
      });
      pageSession = attached.sessionId;
      await c.send("Page.enable", {}, pageSession);
    } catch (err) {
      p.kill(); // never orphan Chrome on a failed launch — the cause of the CLI hang
      proc = null;
      client = null;
      pageSession = null;
      throw err;
    }
  }

  async function evalString(c: CdpClient, sess: string, expression: string): Promise<string> {
    const r = await c.send<{ result?: { value?: string } }>(
      "Runtime.evaluate",
      { expression, returnByValue: true },
      sess,
    );
    return r.result?.value ?? "";
  }

  return {
    async read(url: string): Promise<PageView> {
      if (client === null || pageSession === null) await launch();
      const c = client;
      const sess = pageSession;
      if (c === null || sess === null) throw new Error("the browser failed to start");

      await c.send("Page.navigate", { url }, sess);
      await sleep(1200); // crude settle; a wait_for(load) arrives with the action verbs

      const title = await evalString(c, sess, "document.title");
      const text = await evalString(c, sess, "document.body ? document.body.innerText : ''");
      await c.send("Accessibility.enable", {}, sess);
      const ax = await c.send<{ nodes?: AxNode[] }>("Accessibility.getFullAXTree", {}, sess);

      return { url, title, snapshot: formatAxTree(ax.nodes ?? []), text };
    },

    async close(): Promise<void> {
      try {
        client?.close();
      } catch {
        /* ignore */
      }
      try {
        proc?.kill();
      } catch {
        /* ignore */
      }
      client = null;
      proc = null;
      pageSession = null;
    },
  };
}
