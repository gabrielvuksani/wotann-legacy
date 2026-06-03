import { mkdirSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { CdpClient } from "./cdp";
import type { RawSocket } from "./cdp";
import { formatAxTree, findTarget, boxCenter } from "./perception";
import type { AxNode } from "./perception";
import { allowsRequest } from "./allowlist";
import { keyStroke, SUPPORTED_KEYS } from "./keys";

/** What `browse_read` returns: the page, perceived structurally + as text. */
export interface PageView {
  readonly url: string;
  readonly title: string;
  readonly snapshot: string; // compact accessibility outline
  readonly text: string; // visible text
}

/** An element to act on, by its accessibility role + name (as seen in the snapshot). */
export interface ElementTarget {
  readonly role: string;
  readonly name: string;
}

/** The browser capability the shell hands to tools. Stateful I/O — lives outside core. */
export interface BrowserSession {
  /** Navigate to a URL (allowlist is enforced by the caller) and read the page. */
  read(url: string): Promise<PageView>;
  /** Click an element; returns the resulting page state. */
  click(target: ElementTarget): Promise<PageView>;
  /** Type text into an element; returns the resulting page state. */
  type(target: ElementTarget, text: string): Promise<PageView>;
  /** Press a single key (e.g. Enter to submit a form, Tab to move fields); returns the resulting page. */
  press(key: string): Promise<PageView>;
  /** Stop the browser (kills the Chrome subprocess). */
  close(): Promise<void>;
}

export interface BrowserOptions {
  /** Dedicated profile dir — its own logins, never the user's real Chrome profile. */
  readonly userDataDir: string;
  readonly chromePath?: string;
  /** Headless hides the window; default is headed (watchable). Tests use headless. */
  readonly headless?: boolean;
  /** Default-deny allowlist; navigations to off-allowlist hosts are blocked at the request layer. */
  readonly allowlist?: readonly string[];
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
  const inflight = new Set<string>(); // request ids currently in flight → network-idle detection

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
      await c.send("Page.enable", {}, pageSession); // load events
      await c.send("DOM.enable", {}, pageSession); // box model + focus
      await c.send("Accessibility.enable", {}, pageSession); // the a11y tree
      await c.send("Network.enable", {}, pageSession); // request lifecycle → network-idle

      // Track in-flight requests so actions can wait for the network to settle — modern
      // JS sites finish rendering AFTER the load event. A request blocked by the egress
      // gate (below) fires requestWillBeSent then loadingFailed, so it nets out and never
      // wedges idle detection.
      inflight.clear();
      c.on("Network.requestWillBeSent", (p) => {
        const id = (p as { requestId?: string }).requestId;
        if (id !== undefined) inflight.add(id);
      });
      const settleRequest = (p: unknown): void => {
        const id = (p as { requestId?: string }).requestId;
        if (id !== undefined) inflight.delete(id);
      };
      c.on("Network.loadingFinished", settleRequest);
      c.on("Network.loadingFailed", settleRequest);

      // Full default-deny egress: pause EVERY request — navigations AND subresources
      // (scripts, images, XHR, fetch, beacons) — and block any to an off-allowlist host
      // BEFORE it leaves the machine. Navigation-gating alone left a data-exfiltration
      // channel open (a prompt-injected page could beacon stolen data out through an
      // <img> or fetch); gating all requests closes it. Enforced in code, where a
      // prompt-injected model can't reason past it. The agent perceives pages via the
      // accessibility tree + text (never screenshots), so blocking third-party images
      // and fonts costs it no perception — it only loses the exfil path.
      const allowlist = opts.allowlist ?? [];
      const egressSession = pageSession;
      await c.send(
        "Fetch.enable",
        { patterns: [{ urlPattern: "*", requestStage: "Request" }] },
        egressSession,
      );
      c.on("Fetch.requestPaused", (p) => {
        const params = p as { requestId?: string; request?: { url?: string } };
        const requestId = params.requestId;
        if (requestId === undefined) return;
        const url = params.request?.url ?? "";
        if (allowsRequest(url, allowlist)) {
          void c.send("Fetch.continueRequest", { requestId }, egressSession);
        } else {
          void c.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, egressSession);
        }
      });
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

  /** Lazily start Chrome and return the live client + page session. */
  async function ensure(): Promise<{ c: CdpClient; sess: string }> {
    if (client === null || pageSession === null) await launch();
    if (client === null || pageSession === null) throw new Error("the browser failed to start");
    return { c: client, sess: pageSession };
  }

  /**
   * Wait until no requests have been in flight for `idleMs`, capped at `timeoutMs`. This
   * lets the page's JS-driven content settle before we snapshot it (the load event alone
   * fires too early on modern sites). Polls cheaply; always settles, never hangs — a page
   * that keeps a connection open (SSE/long-poll) just hits the cap and we proceed.
   */
  async function waitForNetworkIdle(idleMs: number, timeoutMs: number): Promise<void> {
    const step = 50;
    const idleNeeded = Math.ceil(idleMs / step);
    const maxSteps = Math.ceil(timeoutMs / step);
    let idleStreak = 0;
    for (let i = 0; i < maxSteps; i++) {
      if (inflight.size === 0) {
        idleStreak += 1;
        if (idleStreak >= idleNeeded) return;
      } else {
        idleStreak = 0;
      }
      await sleep(step);
    }
  }

  /** Read the current page: url, title, accessibility outline, visible text. */
  async function snapshot(c: CdpClient, sess: string): Promise<PageView> {
    const url = await evalString(c, sess, "location.href");
    const title = await evalString(c, sess, "document.title");
    const text = await evalString(c, sess, "document.body ? document.body.innerText : ''");
    const ax = await c.send<{ nodes?: AxNode[] }>("Accessibility.getFullAXTree", {}, sess);
    return { url, title, snapshot: formatAxTree(ax.nodes ?? []), text };
  }

  /**
   * Resolve a target (role + name) to a backing DOM node, or throw a clear error. Retries
   * a few times, re-fetching the accessibility tree each attempt: an element can render a
   * beat late for reasons network-idle won't catch (CSS animations, deferred framework
   * mounts, a tree that changed between snapshot and action). Cheap insurance against the
   * single most common automation flake — "element not found" by a hair of timing.
   */
  async function locate(c: CdpClient, sess: string, target: ElementTarget): Promise<number> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(250);
      const ax = await c.send<{ nodes?: AxNode[] }>("Accessibility.getFullAXTree", {}, sess);
      const node = findTarget(ax.nodes ?? [], target.role, target.name);
      if (node !== null && node.backendDOMNodeId !== undefined) return node.backendDOMNodeId;
    }
    throw new Error(`could not find a ${target.role || "element"} named "${target.name}" on the page`);
  }

  return {
    async read(url: string): Promise<PageView> {
      const { c, sess } = await ensure();
      const loaded = c.waitForEvent("Page.loadEventFired", 8000); // register BEFORE navigating (no missed event)
      await c.send("Page.navigate", { url }, sess);
      await loaded;
      await waitForNetworkIdle(500, 3000); // let JS-driven content settle before snapshotting
      return snapshot(c, sess);
    },

    async click(target: ElementTarget): Promise<PageView> {
      const { c, sess } = await ensure();
      const backendNodeId = await locate(c, sess, target);
      await c.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sess);
      const box = await c.send<{ model: { content: number[] } }>("DOM.getBoxModel", { backendNodeId }, sess);
      const { x, y } = boxCenter(box.model.content);
      const loaded = c.waitForEvent("Page.loadEventFired", 1500); // a click may navigate; register first
      await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sess);
      await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sess);
      await loaded;
      await waitForNetworkIdle(500, 2000); // a click may trigger an SPA update; let it settle
      return snapshot(c, sess);
    },

    async type(target: ElementTarget, text: string): Promise<PageView> {
      const { c, sess } = await ensure();
      const backendNodeId = await locate(c, sess, target);
      await c.send("DOM.focus", { backendNodeId }, sess);
      await c.send("Input.insertText", { text }, sess);
      await sleep(150); // brief settle for input handlers
      return snapshot(c, sess);
    },

    async press(key: string): Promise<PageView> {
      const { c, sess } = await ensure();
      const stroke = keyStroke(key);
      if (stroke === null) {
        throw new Error(`I don't know the key "${key}". I can press: ${SUPPORTED_KEYS.join(", ")}.`);
      }
      // Press whatever is focused (pair with browse_type, which focuses a field first).
      const base = {
        key: stroke.key,
        code: stroke.code,
        windowsVirtualKeyCode: stroke.windowsVirtualKeyCode,
        nativeVirtualKeyCode: stroke.windowsVirtualKeyCode,
      };
      const loaded = c.waitForEvent("Page.loadEventFired", 1500); // Enter may submit a form / navigate
      await c.send(
        "Input.dispatchKeyEvent",
        { type: "keyDown", ...base, ...(stroke.text !== undefined ? { text: stroke.text } : {}) },
        sess,
      );
      await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sess);
      await loaded;
      await waitForNetworkIdle(500, 2000); // a submit may fetch results; let them arrive
      return snapshot(c, sess);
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
