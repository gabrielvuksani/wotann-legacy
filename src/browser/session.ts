import { createHash } from "node:crypto";
import { mkdirSync, existsSync, readFileSync, unlinkSync, readlinkSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { CdpClient, type RawSocket } from "./cdp";
import { BrowserTargetNotFoundError, formatAxTree, findTarget, boxCenter, stitchOutline, targetCandidates, type AxNode, type TargetCandidate } from "./perception";
import { allowsRequest, isAllowed, webHost } from "./allowlist";
import { blockedRequestsList, recordBlockedRequest } from "./blocked";
import { resolvesToInternal, systemDnsLookup } from "./ssrf-dns";
import { installEgressGuard, refreshEgressGuards } from "./egress-refresh";
import { installAntiDetection } from "./anti-detection";
import { keyStroke, SUPPORTED_KEYS } from "./keys";
import type { BrowserScreenshotOptions } from "./screenshot";
import { captureBrowserScreenshot } from "./screenshot-capture";
import { selectAllKeyEvents, type BrowserTypeOptions } from "./typing";
import { browserExtractExpression, type BrowserExtract, type BrowserExtractKind } from "./extract";
import { findTextMatches } from "./find-text";
import { textMatchScrollExpression } from "./text-scroll";
import { textMatchTargetsExpression, withTextMatchTargets } from "./text-targets";
import { selectNativeOption } from "./select";
import { hoverElement } from "./hover";
import type { BlockedRequest, BrowserDownload, BrowserFindTextOptions, BrowserFindTextResult, BrowserOptions, BrowserReadOptions, BrowserScreenshot, BrowserSession, BrowserTab, BrowserWaitTarget, ElementTarget, PageView, ScrollDirection } from "./session-types";

export type { BlockedRequest, BrowserDownload, BrowserFindTextOptions, BrowserFindTextResult, BrowserOptions, BrowserReadOptions, BrowserScreenshot, BrowserSession, BrowserTab, BrowserWaitTarget, ElementTarget, PageView, ScrollDirection } from "./session-types";
const CHROME_CANDIDATES: readonly string[] = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export function findChrome(override?: string): string | null {
  if (override !== undefined && override.length > 0 && existsSync(override)) return override;
  return CHROME_CANDIDATES.find((p) => existsSync(p)) ?? null;
}

/**
 * A crashed or killed run can leave a Chrome process holding the dedicated profile. A new Chrome
 * then silently defers to that orphan and never exposes a debug port ("did not expose a DevTools
 * port in time"). Chrome's `SingletonLock` symlinks to "<host>-<pid>"; terminate that pid and clear
 * the singleton files so the profile is reusable. Best-effort, and safe here because this only runs
 * when we're starting our own browser on a dedicated profile (any Chrome on it is an orphan).
 */
function killOrphanChrome(userDataDir: string): void {
  try {
    const target = readlinkSync(join(userDataDir, "SingletonLock")); // "<host>-<pid>"
    const pid = Number(target.slice(target.lastIndexOf("-") + 1));
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid);
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* no lock - nothing to recover */
  }
  for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    try {
      unlinkSync(join(userDataDir, f));
    } catch {
      /* fine */
    }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function pageState(url: string, title: string, snapshot: string, text: string): string {
  return `page-${createHash("sha256").update(url).update("\n").update(title).update("\n").update(snapshot).update("\n").update(text).digest("hex").slice(0, 16)}`;
}

/**
 * Create a lazy browser session: Chrome is only spawned on the first `read`. It runs
 * in its own dedicated profile (`userDataDir`), driven over raw CDP (the proven
 * zero-dependency path: spawn with `--remote-debugging-port=0`, read the chosen port
 * from DevToolsActivePort, connect over Bun's WebSocket).
 */
export function createBrowserSession(opts: BrowserOptions): BrowserSession {
  let proc: Bun.Subprocess | null = null;
  let client: CdpClient | null = null;
  // Target topology (multi-tab + out-of-process iframes). Auto-attach gives every page,
  // every cross-origin frame, and every new tab its own CDP session; we track them here.
  const pages: string[] = []; //          page session ids in attach order; the current page is the newest
  const frames = new Set<string>(); //    live iframe (OOPIF) session ids - the current page's frames
  const ready = new Map<string, Promise<void>>(); // per-session: domains enabled + egress gated
  const guardScripts = new Map<string, string>(); // CDP new-document script ids, so allowlist refresh replaces them
  let lastActed: string | null = null; //  session we last clicked/typed in, so `press` targets it
  const actionHistory: string[] = []; //   page URLs captured before each page mutation, for browser-level undo
  const inflight = new Set<string>(); //   request ids in flight (all sessions) -> network-idle detection
  const blocked = new Map<string, BlockedRequest>();
  // Mutable: starts from config, grows when the user consents to a new site. The Fetch egress
  // handler reads it live, so a granted host is permitted on the very next request.
  const allowlist: string[] = [...(opts.allowlist ?? [])];
  let freeEgress = false; // gated default; shell flips to free for full/autopilot via setEgressMode
  const downloadDir = opts.downloadDir ?? join(opts.userDataDir, "Downloads");
  // Per-session DNS-rebinding cache: host -> does it resolve to an internal address. Filled lazily by
  // the egress handler so each host is resolved at most once; bounded inside resolvesToInternal.
  const dnsCache = new Map<string, boolean>();

  /** The page the agent is currently working on - the most recently opened tab. */
  const current = (): string | null => pages.at(-1) ?? null;

  function recordBlocked(url: string, overrideReason?: BlockedRequest["reason"]): void {
    recordBlockedRequest(blocked, url, overrideReason);
  }

  function blockedList(): readonly BlockedRequest[] {
    return blockedRequestsList(blocked);
  }

  type DownloadFile = { readonly path: string; readonly bytes: number; readonly mtimeMs: number };

  function completedDownloads(): Map<string, DownloadFile> {
    mkdirSync(downloadDir, { recursive: true });
    const out = new Map<string, DownloadFile>();
    for (const name of readdirSync(downloadDir)) {
      if (name.endsWith(".crdownload") || name.endsWith(".tmp")) continue;
      const path = join(downloadDir, name);
      try {
        const stat = statSync(path);
        if (stat.isFile()) out.set(path, { path, bytes: stat.size, mtimeMs: stat.mtimeMs });
      } catch {
        /* a file can disappear while Chrome is renaming it */
      }
    }
    return out;
  }

  async function waitForDownload(before: Map<string, DownloadFile>): Promise<DownloadFile> {
    let stable: DownloadFile | null = null;
    const deadline = Date.now() + 30_000;
    while (Date.now() <= deadline) {
      const candidates = [...completedDownloads().values()]
        .filter((file) => {
          const prior = before.get(file.path);
          return prior === undefined || prior.bytes !== file.bytes || prior.mtimeMs !== file.mtimeMs;
        }).sort((a, b) => b.mtimeMs - a.mtimeMs);
      const candidate = candidates[0] ?? null;
      if (candidate !== null && stable?.path === candidate.path && stable.bytes === candidate.bytes) return candidate;
      stable = candidate;
      await sleep(250);
    }
    throw new Error("download did not finish in time.");
  }

  const adapt = (ws: WebSocket): RawSocket => ({ send: (s) => ws.send(s), close: () => ws.close() });

  /** Connect to the CDP WebSocket, retrying - DevToolsActivePort appears slightly before the ws server is ready. */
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

  /** Send a command, ignoring failure - for best-effort domain setup on a fresh target. */
  async function trySend(c: CdpClient, method: string, params: Record<string, unknown>, sessionId: string): Promise<void> {
    try {
      await c.send(method, params, sessionId);
    } catch {
      /* a domain a particular target type doesn't support - fine to skip */
    }
  }

  /**
   * Enable the domains we drive on a freshly-attached target, and gate its egress. Applied to
   * EVERY page and frame session - so a new tab or a cross-origin iframe is contained by the
   * same default-deny request firewall as the main page, never left ungated.
   */
  async function setupSession(c: CdpClient, sessionId: string): Promise<void> {
    await trySend(c, "Page.enable", {}, sessionId); //          load events
    await trySend(c, "DOM.enable", {}, sessionId); //           box model + focus
    await trySend(c, "Accessibility.enable", {}, sessionId); // the a11y tree (perception)
    await trySend(c, "Network.enable", {}, sessionId); //       request lifecycle -> network-idle
    // Treat the page as focused for synthetic input even when the OS window isn't - so typing
    // and Enter work in HEADED (watchable) mode without yanking real focus from the user.
    await trySend(c, "Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
    await trySend(c, "Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId); // egress (HTTP)
    // Page-layer egress guard for the channels Fetch can't reach: WebSocket (allowlist parity) and
    // WebRTC (disabled). Injected at document-start so it runs before any page script.
    await installEgressGuard(c, sessionId, allowlist, guardScripts, freeEgress);
    // Anti-detection fingerprint shim (navigator.webdriver=false, plugins, window.chrome). Static, so it
    // needs no tracking and survives egress-guard refreshes; strictly subordinate to the egress allowlist.
    await installAntiDetection(c, sessionId);
    await trySend(c, "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId); // nested frames
  }

  function refreshPageEgressGuards(): void {
    if (client !== null) void refreshEgressGuards(client, [...ready.keys()], allowlist, guardScripts, freeEgress);
  }

  async function launch(): Promise<void> {
    const chrome = findChrome(opts.chromePath);
    if (chrome === null) {
      throw new Error("Google Chrome was not found. Install Chrome, or set AGENT_CHROME_PATH.");
    }
    mkdirSync(opts.userDataDir, { recursive: true });
    mkdirSync(downloadDir, { recursive: true });
    killOrphanChrome(opts.userDataDir); // recover the profile if a prior run crashed and left Chrome holding it
    // A reused profile may still hold a DevToolsActivePort from a previous (killed)
    // run, pointing at a now-dead port. Remove it so the poll below waits for THIS
    // Chrome to publish its fresh port instead of connecting to the stale one.
    try {
      unlinkSync(join(opts.userDataDir, "DevToolsActivePort"));
    } catch {
      /* no stale file - fine */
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
      try {
        await c.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir, eventsEnabled: true });
      } catch {
        /* older Chromium builds can skip this; a later download will time out honestly */
      }

      // One global egress handler for EVERY target: a paused request is continued or failed on
      // the exact session that paused it (flatten mode tags each event with its sessionId). Full
      // default-deny - navigations AND subresources (scripts/images/XHR/fetch/beacons) to an
      // off-allowlist host are blocked before they leave the machine. The agent perceives pages
      // via the a11y tree + text (never screenshots), so blocking third-party images costs no
      // perception - it only severs the exfil path. Applies to new tabs and cross-origin frames too.
      c.on("Fetch.requestPaused", (params, sessionId) => {
        const p = params as { requestId?: string; request?: { url?: string } };
        if (p.requestId === undefined || sessionId === undefined) return;
        const requestId = p.requestId;
        const url = p.request?.url ?? "";
        // Fire-and-forget, but SWALLOW rejections: the target session can detach between the
        // pause and our reply (a cross-origin frame finishing/navigating), which rejects with
        // "session not found" - an unhandled rejection that would otherwise crash the process.
        const swallow = (): void => {};
        const block = (reason?: BlockedRequest["reason"]): void => {
          recordBlocked(url, reason);
          void c.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId).catch(swallow);
        };
        // Gate 1 (sync): free egress, else allowlist + static-asset CDNs; allowsRequest denies internal IPs.
        if (!allowsRequest(url, allowlist, freeEgress)) {
          block();
          return;
        }
        // Gate 2 (DNS-rebinding): an allowlisted HOSTNAME must not resolve to an internal address. Async
        // and cached per host; literal IPs were already settled by gate 1, and a non-web scheme (ws, which
        // webHost does not parse) skips this gate but stays held to the literal-IP allowlist above.
        const host = webHost(url);
        if (host === null) {
          void c.send("Fetch.continueRequest", { requestId }, sessionId).catch(swallow);
          return;
        }
        void resolvesToInternal(host, systemDnsLookup, dnsCache)
          .then((internal) =>
            internal ? block("internal_dns") : void c.send("Fetch.continueRequest", { requestId }, sessionId).catch(swallow),
          )
          .catch(swallow);
      });

      // Network-idle tracking across ALL targets (page + frames + tabs share one in-flight set),
      // so actions can wait for JS-driven content to settle before snapshotting. A request the
      // egress gate blocks fires requestWillBeSent then loadingFailed, so it nets out cleanly.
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

      // Topology: with browser-level auto-attach, every page, every out-of-process iframe, and
      // every new tab announces itself here with its own session. Set each up (domains + egress)
      // and record it; the current page is always the newest one. Detaches clean up the maps.
      c.on("Target.attachedToTarget", (params) => {
        const info = params as { sessionId?: string; targetInfo?: { type?: string } };
        const sid = info.sessionId;
        if (sid === undefined) return;
        if (info.targetInfo?.type === "page") {
          pages.push(sid);
          ready.set(sid, setupSession(c, sid));
        } else if (info.targetInfo?.type === "iframe") {
          frames.add(sid);
          ready.set(sid, setupSession(c, sid));
        }
      });
      c.on("Target.detachedFromTarget", (params) => {
        const sid = (params as { sessionId?: string }).sessionId;
        if (sid === undefined) return;
        const i = pages.indexOf(sid);
        if (i >= 0) pages.splice(i, 1);
        frames.delete(sid);
        ready.delete(sid);
        guardScripts.delete(sid);
        if (lastActed === sid) lastActed = null;
      });

      // Turn on auto-attach (flatten), then wait for the initial tab to attach + finish setup.
      await c.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
      for (let i = 0; i < 100 && current() === null; i++) await sleep(20);
      if (current() === null) await c.send("Target.createTarget", { url: "about:blank" }); // fallback: open one
      for (let i = 0; i < 100 && current() === null; i++) await sleep(20);
      const first = current();
      if (first === null) throw new Error("the browser did not open a page in time.");
      await ready.get(first); // domains enabled + egress gated on the first page
    } catch (err) {
      p.kill(); // never orphan Chrome on a failed launch - the cause of the CLI hang
      proc = null;
      client = null;
      pages.length = 0;
      frames.clear();
      ready.clear();
      lastActed = null;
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

  async function evalJson<T>(c: CdpClient, sess: string, expression: string): Promise<T> {
    const raw = await evalString(c, sess, `JSON.stringify((${expression}))`);
    return JSON.parse(raw) as T;
  }

  /** Lazily start Chrome and return the live client + current page session (domains ready). */
  async function ensure(): Promise<{ c: CdpClient; sess: string }> {
    if (client === null) await launch();
    const cur = current();
    if (client === null || cur === null) throw new Error("the browser failed to start");
    await ready.get(cur); // domains enabled + egress gated before we use it
    return { c: client, sess: cur };
  }

  /**
   * Wait until no requests have been in flight for `idleMs`, capped at `timeoutMs`. This
   * lets the page's JS-driven content settle before we snapshot it (the load event alone
   * fires too early on modern sites). Polls cheaply; always settles, never hangs - a page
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

  /** Capture the current page's URL so a later browser-level undo can return to it. Best-effort. */
  async function recordUndoPoint(c: CdpClient): Promise<void> {
    const sess = current();
    if (sess === null) return;
    try {
      actionHistory.push(await evalString(c, sess, "location.href"));
    } catch {
      /* ignore - undo just won't have this point */
    }
  }

  /** Read the current page: url/title/text + a stitched outline (main frame + child frames). */
  async function snapshot(c: CdpClient, meta: Pick<PageView, "loadTimedOut"> = {}): Promise<PageView> {
    const sess = current();
    if (sess === null) throw new Error("no page is open");
    await ready.get(sess);
    const url = await evalString(c, sess, "location.href");
    const title = await evalString(c, sess, "document.title");
    const text = await evalString(c, sess, "document.body ? document.body.innerText : ''");
    const mainAx = await c.send<{ nodes?: AxNode[] }>("Accessibility.getFullAXTree", {}, sess);
    // Cross-origin iframes are separate sessions; read each and stitch it into the outline.
    const frameOutlines: string[] = [];
    for (const frameSess of [...frames]) {
      try {
        await ready.get(frameSess);
        const fax = await c.send<{ nodes?: AxNode[] }>("Accessibility.getFullAXTree", {}, frameSess);
        frameOutlines.push(formatAxTree(fax.nodes ?? []));
      } catch {
        /* a frame can detach mid-read - skip it */
      }
    }
    const stitched = stitchOutline(formatAxTree(mainAx.nodes ?? []), frameOutlines);
    return { url, title, state: pageState(url, title, stitched, text), snapshot: stitched, text, ...meta, blockedRequests: blockedList() };
  }

  // Each row keeps its backing session: visible indices compact past detached tabs, so an index
  // alone cannot be mapped back onto the raw `pages` array.
  async function tabList(c: CdpClient): Promise<readonly { tab: BrowserTab; sess: string }[]> {
    const active = current();
    const out: { tab: BrowserTab; sess: string }[] = [];
    for (const sess of pages) {
      try {
        await ready.get(sess);
        out.push({
          sess,
          tab: {
            index: out.length + 1,
            url: await evalString(c, sess, "location.href"),
            title: await evalString(c, sess, "document.title"),
            active: sess === active,
          },
        });
      } catch {
        /* tab detached mid-list - skip it */
      }
    }
    return out;
  }

  /**
   * Resolve a target (role + name) to the session + backing DOM node that owns it, or throw.
   * Searches the current page and child frames, retrying for late-rendered elements.
   */
  async function locate(c: CdpClient, target: ElementTarget): Promise<{ sess: string; backendNodeId: number }> {
    const candidates = new Map<string, TargetCandidate>();
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(250);
      const cur = current();
      if (cur === null) break;
      for (const sess of [cur, ...frames]) {
        try {
          const ax = await c.send<{ nodes?: AxNode[] }>("Accessibility.getFullAXTree", {}, sess);
          const nodes = ax.nodes ?? [];
          const node = findTarget(nodes, target.role, target.name);
          if (node !== null && node.backendDOMNodeId !== undefined) return { sess, backendNodeId: node.backendDOMNodeId };
          for (const candidate of targetCandidates(nodes, target.role, target.name, 8)) {
            const key = `${candidate.role.toLowerCase()}\u0000${candidate.name.toLowerCase()}`;
            if (!candidates.has(key)) candidates.set(key, candidate);
          }
        } catch {
          /* a frame can detach mid-search - skip it */
        }
      }
    }
    throw new BrowserTargetNotFoundError(target, [...candidates.values()].slice(0, 8));
  }

  return {
    async read(url: string, options: BrowserReadOptions = {}): Promise<PageView> {
      const { c, sess } = await ensure();
      const timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 8_000, 30_000));
      const loaded = c.waitForEvent("Page.loadEventFired", timeoutMs); // register BEFORE navigating (no missed event)
      await c.send("Page.navigate", { url }, sess);
      const didLoad = await loaded;
      await waitForNetworkIdle(500, didLoad ? 3000 : 1000); // let JS-driven content settle before snapshotting
      return snapshot(c, { loadTimedOut: !didLoad });
    },

    async currentPage(): Promise<PageView> {
      const { c } = await ensure();
      await waitForNetworkIdle(250, 1000);
      return snapshot(c);
    },

    async findText(query: string, options: BrowserFindTextOptions = {}): Promise<BrowserFindTextResult> {
      const { c, sess } = await ensure();
      await waitForNetworkIdle(250, 1000);
      let view = await snapshot(c);
      const matches = findTextMatches(view.text, query, options);
      const targetedMatches = matches.length === 0 ? matches : withTextMatchTargets(matches, await evalJson<unknown[]>(c, sess, textMatchTargetsExpression(query, matches.length)));
      let scrolledTo: number | undefined;
      if (options.scrollTo !== undefined && matches.length > 0) {
        const wanted = Math.max(1, Math.min(matches.length, Math.trunc(options.scrollTo)));
        if (await evalJson<boolean>(c, sess, textMatchScrollExpression(query, wanted))) {
          scrolledTo = wanted;
          await sleep(150);
          view = await snapshot(c);
        }
      }
      return { view, matches: targetedMatches, ...(scrolledTo !== undefined ? { scrolledTo } : {}) };
    },

    async waitFor(target: BrowserWaitTarget): Promise<PageView> {
      const { c } = await ensure();
      const timeoutMs = Math.max(250, Math.min(target.timeoutMs ?? 10_000, 30_000));
      const deadline = Date.now() + timeoutMs;
      const wantText = target.text?.trim().toLowerCase();
      const wantUrl = target.urlIncludes?.trim();
      const wantRole = target.role?.trim() ?? "";
      const wantName = target.name?.trim() ?? "";
      const absent = target.absent === true;
      if ((wantText ?? "").length === 0 && (wantUrl ?? "").length === 0 && wantName.length === 0) {
        throw new Error("wait_for needs text, urlIncludes, or a role/name target.");
      }
      while (Date.now() <= deadline) {
        let found = false;
        const cur = current();
        if (cur !== null) {
          if (wantText !== undefined && wantText.length > 0) {
            const text = await evalString(c, cur, "document.body ? document.body.innerText : ''");
            found ||= text.toLowerCase().includes(wantText);
          }
          if (wantUrl !== undefined && wantUrl.length > 0) {
            const url = await evalString(c, cur, "location.href");
            found ||= url.includes(wantUrl);
          }
        }
        if (wantName.length > 0) {
          try {
            await locate(c, { role: wantRole, name: wantName });
            found = true;
          } catch {
            /* keep polling */
          }
        }
        if (absent ? !found : found) return snapshot(c);
        await sleep(250);
      }
      const desc =
        wantText !== undefined && wantText.length > 0
          ? `text "${target.text}"`
          : wantUrl !== undefined && wantUrl.length > 0
            ? `URL containing "${target.urlIncludes}"`
            : `${wantRole || "element"} "${wantName}"`;
      throw new Error(`timed out waiting for ${desc}${absent ? " to disappear" : ""}`);
    },

    async extract(kind: BrowserExtractKind, limit: number): Promise<BrowserExtract> {
      const { c, sess } = await ensure();
      return { kind, items: await evalJson<Record<string, string>[]>(c, sess, browserExtractExpression(kind, limit)) };
    },

    async screenshot(options?: BrowserScreenshotOptions): Promise<BrowserScreenshot> {
      const { c, sess } = await ensure();
      await waitForNetworkIdle(250, 1000);
      const view = await snapshot(c);
      const viewport = await evalJson<{ width?: number; height?: number }>(
        c,
        sess,
        `({ width: window.innerWidth, height: window.innerHeight })`,
      );
      return captureBrowserScreenshot(c, sess, viewport, view, options);
    },

    async tabs(): Promise<readonly BrowserTab[]> {
      const { c } = await ensure();
      return (await tabList(c)).map((row) => row.tab);
    },

    async switchToTab(index: number): Promise<PageView> {
      const { c } = await ensure();
      const row = (await tabList(c)).find((r) => r.tab.index === index);
      const at = row === undefined ? -1 : pages.indexOf(row.sess);
      if (row === undefined || at === -1) throw new Error(`there is no browser tab ${index}.`);
      pages.splice(at, 1);
      pages.push(row.sess);
      await c.send("Page.bringToFront", {}, row.sess);
      return snapshot(c);
    },

    blockedRequests(): readonly BlockedRequest[] {
      return blockedList();
    },

    async click(target: ElementTarget): Promise<PageView> {
      const { c } = await ensure();
      await recordUndoPoint(c); // remember where we were, so this action can be undone
      const { sess, backendNodeId } = await locate(c, target); // may be a frame's session
      await c.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sess);
      const box = await c.send<{ model: { content: number[] } }>("DOM.getBoxModel", { backendNodeId }, sess);
      const { x, y } = boxCenter(box.model.content);
      const loaded = c.waitForEvent("Page.loadEventFired", 1500); // a click may navigate or open a tab; register first
      await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sess);
      await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sess);
      lastActed = sess;
      await loaded;
      await waitForNetworkIdle(500, 2000); // navigation / new tab / SPA update - let it settle
      return snapshot(c); // reads the current page - the new tab, if the click opened one
    },

    async hover(target: ElementTarget): Promise<PageView> {
      const { c } = await ensure();
      const { sess, backendNodeId } = await locate(c, target);
      await hoverElement({ c, sess, backendNodeId });
      lastActed = sess;
      await sleep(250);
      return snapshot(c);
    },
    async type(target: ElementTarget, text: string, options: BrowserTypeOptions = {}): Promise<PageView> {
      const { c } = await ensure();
      await recordUndoPoint(c); // remember where we were, so this action can be undone
      const { sess, backendNodeId } = await locate(c, target);
      await c.send("DOM.focus", { backendNodeId }, sess);
      if (options.replace === true) {
        for (const event of selectAllKeyEvents()) {
          await c.send("Input.dispatchKeyEvent", { ...event }, sess);
        }
      }
      await c.send("Input.insertText", { text }, sess);
      lastActed = sess;
      await sleep(150); // brief settle for input handlers
      return snapshot(c);
    },

    async select(target: ElementTarget, option: string): Promise<PageView> {
      const { c } = await ensure();
      await recordUndoPoint(c); // remember where we were, so this action can be undone
      const { sess, backendNodeId } = await locate(c, target);
      await selectNativeOption({ c, sess, backendNodeId, target, option });
      lastActed = sess;
      await sleep(150); // brief settle for change handlers
      return snapshot(c);
    },

    async upload(target: ElementTarget, files: readonly string[]): Promise<PageView> {
      const { c } = await ensure();
      await recordUndoPoint(c); // a reload/undo point clears an unsubmitted file selection on normal pages
      const { sess, backendNodeId } = await locate(c, target);
      await c.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sess);
      await c.send("DOM.setFileInputFiles", { files: [...files], backendNodeId }, sess);
      lastActed = sess;
      await sleep(150); // brief settle for change handlers / filename UI
      return snapshot(c);
    },

    async download(target: ElementTarget) {
      const { c } = await ensure();
      const before = completedDownloads();
      await recordUndoPoint(c);
      const { sess, backendNodeId } = await locate(c, target);
      await c.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sess);
      const box = await c.send<{ model: { content: number[] } }>("DOM.getBoxModel", { backendNodeId }, sess);
      const { x, y } = boxCenter(box.model.content);
      await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sess);
      await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sess);
      lastActed = sess;
      const file = await waitForDownload(before);
      await waitForNetworkIdle(250, 1000);
      const view = await snapshot(c);
      return { url: view.url, title: view.title, pageState: view.state, snapshot: view.snapshot, text: view.text, fileName: basename(file.path), path: file.path, bytes: file.bytes };
    },

    async press(key: string): Promise<PageView> {
      const { c } = await ensure();
      await recordUndoPoint(c); // remember where we were, so this action can be undone
      const stroke = keyStroke(key);
      if (stroke === null) {
        throw new Error(`I don't know the key "${key}". I can press: ${SUPPORTED_KEYS.join(", ")}.`);
      }
      const sess = lastActed ?? current(); // press where we last acted (e.g. the field we just typed in)
      if (sess === null) throw new Error("no page is open");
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
      return snapshot(c);
    },

    async scroll(direction: ScrollDirection): Promise<PageView> {
      const { c, sess } = await ensure();
      const dy = direction === "up" ? -800 : 800; // roughly a viewport; negative scrolls up
      await c.send("Runtime.evaluate", { expression: `window.scrollBy(0, ${dy})` }, sess);
      await waitForNetworkIdle(500, 2000); // lazy / infinite-scroll content loads as you scroll
      return snapshot(c);
    },

    async back(): Promise<PageView> {
      const { c, sess } = await ensure();
      const loaded = c.waitForEvent("Page.loadEventFired", 3000); // back usually reloads the prior page
      await c.send("Runtime.evaluate", { expression: "history.back()" }, sess);
      await loaded;
      await waitForNetworkIdle(500, 2000);
      return snapshot(c);
    },

    async undo(): Promise<PageView> {
      const { c, sess } = await ensure();
      const url = actionHistory.pop(); // the page as it was just before the last action
      if (url === undefined) {
        throw new Error("there's nothing to undo - no browser action has been taken yet.");
      }
      const loaded = c.waitForEvent("Page.loadEventFired", 8000);
      await c.send("Page.navigate", { url }, sess); // re-navigate clears an unsubmitted field; returns from a submit
      await loaded;
      await waitForNetworkIdle(500, 3000);
      return snapshot(c);
    },

    allows(url: string): boolean {
      return isAllowed(url, allowlist, freeEgress);
    },

    setEgressMode(free: boolean): void {
      if (free === freeEgress) return; // no-op when unchanged: avoid redundant page-guard refreshes
      freeEgress = free;
      void refreshPageEgressGuards(); // push the new mode onto any open page's WebSocket guard now
    },

    allow(host: string): void {
      const h = host.toLowerCase().trim();
      if (h.length > 0 && !allowlist.includes(h)) allowlist.push(h);
      void refreshPageEgressGuards();
    },

    setAllowlist(hosts: readonly string[]): void {
      allowlist.splice(0, allowlist.length);
      for (const host of hosts) {
        const h = host.toLowerCase().trim();
        if (h.length > 0 && !allowlist.includes(h)) allowlist.push(h);
      }
      void refreshPageEgressGuards();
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
      pages.length = 0;
      frames.clear();
      ready.clear();
      lastActed = null;
      actionHistory.length = 0;
      blocked.clear();
    },
  };
}
