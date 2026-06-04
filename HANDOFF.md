# HANDOFF — Personal AI Agent (implementation continuation)

**Date:** 2026-06-03 · **Status:** A real, usable personal computer-use agent. It
**remembers you** (durable memory + persona), **edits your files** reversibly, and
**operates its own browser robustly on real sites** — reading, clicking, typing,
submitting forms (Enter), scrolling, going back, **following new tabs**, and **acting
inside cross-origin iframes** — where **every request, on every tab and frame, is gated
by a full default-deny egress firewall**, all behind a preview→confirm→undo consent gate.
It also carries a **full trust-UX surface**: an auditable **activity log**, **undo** for
browser actions, a **second-model Verify** pass (confidence against silent failure), and a
**graceful kill switch** (Ctrl-C, no orphaned browser); plus **intelligent retry** of
transient model failures. Provider-neutral spine, live immune system. The **entire v1 surface is now dogfood-validated live** (real gpt-5.5, real
headed Chrome): memory, files+consent, browser (read/click/type/press+submit/scroll/back/undo,
multi-tab, cross-origin iframes), egress containment, and trust-UX (activity log, undo, Verify,
kill switch). **Step 4 (cross-platform) has begun: the daemon's full streaming + consent + kill-switch
surface is now exposed over RPC** — a persistent SSE event channel (`GET /events`), fire-and-forget
`chat.send`, `chat.approve`, and `chat.cancel` — server side DONE + tested end-to-end through the real
HTTP daemon (`ba2b81e`), AND a **remote CLI client now drives it** (`bun run cli:remote`, `2300cf1`) —
proven live across two OS processes on the real ChatGPT plan (a real turn: connect → send → gpt-5.5 →
files_read → streamed answer → clean exit). The whole wire is dogfoodable today; a phone/desktop client +
relay remain. The wire has also been HARDENED — a **per-session message queue** (a second message to a
busy session runs next, in order; every event carries a turnId; `88b95aa`), approval-timeout, graceful
Ctrl-C (`14487bf`, `97ce38b`; use `./remote` for interactive runs) — and the **last egress residual is
CLOSED**: a page-layer guard blocks off-allowlist WebSocket + disables WebRTC, verified live (`bc101fa`).
**65 commits on `main`, sole-authored by Gabriel Vuksani (zero AI attribution), 324 tests green,
`bun run verify` clean, working tree clean.** Dogfooding caught + fixed four seam bugs: `5c01c33` Verify crying wolf, `9b0d949`
headed-mode typing (focus emulation), `dfbde6f` crash-on-detached-session + orphaned-profile
auto-recovery. Read this whole file first.

---

## Kickoff prompt (paste into the fresh session)

```text
Read HANDOFF.md, then continue.

We are building a personal AI agent that lives on your computer and does things for you —
a better Hermes Agent + OpenClaw, for EVERYONE (tech geek to non-technical grandparent).
Cross-platform and model-agnostic by architecture. NOT a coding tool in v1; a coding agent
is a later ecosystem app.

The ENTIRE v1 capability surface is BUILT and DOGFOOD-VALIDATED live on the user's real ChatGPT-plan
model (gpt-5.5) in a real headed Chrome: durable memory + persona ("the brain"); reversible file
edits; a contained browser that reads/clicks/types/submits-forms/scrolls/goes-back/undoes, follows
new tabs, and acts inside cross-origin iframes — every request gated by a full default-deny egress
firewall; and a full trust-UX surface (activity log, undo, second-model Verify, graceful kill switch).
The spine is clean (functional core / imperative shell), the immune system (bun run check) is live,
and the git history has ZERO AI attribution — keep it that way.

NEXT STEP (Gabriel's plan): Step 4 — CROSS-PLATFORM, continued. The daemon's STREAMING + CONSENT +
KILL-SWITCH are now exposed over RPC (server side DONE, `ba2b81e`): a persistent SSE channel
(`GET /events?session=`), fire-and-forget `chat.send` (returns {turnId}; the reply + all events stream
on the channel), `chat.approve`, `chat.cancel`. The remote CLI client is DONE (`bun run cli:remote`,
`2300cf1`) and proven live on the real ChatGPT plan, so the whole wire is dogfoodable today. NEXT: the
phone/desktop client (iOS PWA → Capacitor) + the relay (Cloudflare Tunnel / Tailscale) — port
`src/cli/daemon-client.ts` as the client logic. See §5 Step 4 + §6 #1. (Or do whatever the
user names instead.) Standing rules: trust the decisions, VERIFY cited facts (browser/protocol facts
are volatile), immutable data, many small files (≤800 lines, CI-enforced), TDD, research-before-coding,
spike risky integrations + prove features live before claiming done. The user says WHAT; you decide HOW.
```

---

## 1. What this is (don't lose sight)

A **personal computer-use agent for everyone** — the better Hermes + OpenClaw. It wins on
**adoption**, and each win is structural, not a slogan:
- **Setup:** one tap, no API keys (runs on the user's own ChatGPT/Claude plan).
- **Security:** structural containment (token even on localhost, path confinement, default-deny
  allowlist enforced in code) — not prompt wording.
- **Trust:** preview → confirm → undo, an honest activity log, honest failure states.
- **Memory:** durable and on by default — it remembers you across conversations.

Cross-platform **Mac / Windows / iOS** is the ambition. The architecture is **daemon = source
of truth, every client (CLI today, GUI/iOS later) = a thin control surface that talks RPC**.
This is NOT a coding tool in v1; a coding agent is a later ecosystem app (possibly a revival of
the old `wotann` project). Provider plumbing (the ChatGPT-subscription path) was built to enable
testing with a real frontier model at zero cost — it is means, not the product.

## 2. Read these for full context

- **`docs/handoffs/2026-06-02-research-and-design.md`** — the PRIOR audited handoff: vision
  correction, the four adoption wins, the MXC/OpenShell substrate pivot, §10 brutal gaps, the
  FACT-RELIABILITY rule, the build-safe-next-step that produced the skeleton.
- **`docs/superpowers/specs/2026-06-02-personal-agent-v1-design.md`** — the v1 build-from spec
  (greenfield spine + wotann port policy + the build order).
- **`docs/superpowers/specs/2026-06-02-brain-memory-persona-design.md`** — the brain design
  (memory + persona); the corrected 3-layer model, scope, integration seam, recon-derived port order.
- **`docs/superpowers/specs/2026-06-03-browser-computer-use-design.md`** — browser computer-use
  ("Watchable Sandbox Profile"): the security evidence (why NOT the user's real browser), the
  honest capability ceiling, the Bun/CDP build path + gotchas, the read→actions slice plan.
- **`docs/research/2026-06-02-corrected-strategy.md`** — strategy (market, differentiation, risks);
  facts verification-gated.
- **`README.md`** + **`DECISIONS.lock.md`** — the code's own layout + the locked, machine-enforced invariants.
- **Auto-memory** (`~/.claude/projects/-Users-gabrielvuksani-Projects-agentic-agent/memory/`):
  `MEMORY.md` (index), `project-north-star.md`, `project-walking-skeleton-built.md`,
  `project-model-access-constraint.md`, `feedback-remove-obstructing-hooks.md`.
- **Engram** (`mem_search`): `reference/codex-chatgpt-protocol`, `reference/wotann-brain-map`,
  `model-access/subscription-revocation-risk`, `implementation/brain`,
  `implementation/hands-and-brain-deepening`, `implementation/browser-read`,
  `implementation/browser-actions`, `implementation/retry-and-navguard`,
  `cases/forget-over-deletion`, `cases/browser-lifecycle`.

## 3. What's built (the code)

Clean Bun + TypeScript (strict), zero god-files, immune system from commit #1. Functional core /
imperative shell: `src/core/` is a **pure** reducer `(state, event) → {state, next}` (a `NextStep`
ADT) — no I/O, names no provider; everything else is the shell. Layout (also in `README.md`):

```
src/
  core/      pure agent loop, NextStep ADT, neutral domain types          (CORE — untouched all session)
  tools/     typed registry, deterministic risk, path-confinement guard
             builtins: files_search/read/read_many/list (safe), files_write/files_restore (caution)
  memory/    durable memory (bun:sqlite + FTS5): store, pure recall builder, capture,
             remember/recall/forget tools; near-dup dedup + compact-on-open self-heal
  persona/   the triad (identity · soul · voice): immutable type + pure renderer + persona.json loader
  browser/   browser computer-use: cdp (tiny CDP-over-WebSocket client; session-aware event handlers),
             session (Bun.spawn Chrome, lazy; multi-tab + OOPIF-iframe topology via Target auto-attach;
             per-session egress + network-idle), perception (pure a11y-tree → outline; findTarget;
             boxCenter; stitchOutline for frames), allowlist (pure, default-deny; allowsRequest egress
             rule), keys (pure keymap), tools (browse_read/scroll/back safe; click/type/press caution)
  sessions/  append-only JSONL event log (source of truth + audit trail); activity (pure formatActivity → the --activity record)
  providers/ neutral ModelProvider: scripted, openai-compatible, chatgpt-subscription, + factory (signal forwarded to fetch = kill switch)
  runtime/   driver (interprets NextStep, risk-gated approval, live onEvent/onDelta, intelligent retry,
             second-model verify, kill-switch abort), brain (composeSystemPrompt = persona + operational +
             memory), retry (pure classifier), verify (pure verdict builder/parser)
  rpc/       protocol + GENERATED dispatcher (router is data); methods health/session.history +
             chat.send/chat.approve/chat.cancel; turns = per-session event hub (transport-neutral EventSink)
  daemon/    loopback HTTP server (POST /rpc + SSE GET /events channel), 32-byte token, Host/Origin allowlist; sse = stream encoder
  cli/       the desktop chat client (args, chat) — streaming, consent prompts, --memories, --activity, Ctrl-C kill switch
  config/    provider selection + workspace/paths (the only place that names providers)
scripts/     the immune system: file-size, wired-or-deleted, core-purity, dispatcher-fresh, decision-lock
```

Locked invariants (`DECISIONS.lock.md`, machine-checked): core names no provider · ≤800-line files ·
wired-or-deleted · generated dispatcher · functional-core/imperative-shell · structural trust · secure
transport even on localhost · immutability · **memory & persona are shell-side** · **browser actions
are contained, not trusted**.

## 4. What's been built (feature timeline → commits)

**Prior session — the real-model path** (plumbing for testing, now stable):
`675d6e8` ChatGPT-subscription provider · `465b5d1`/`74fc259`/`bfbddca` CLI fixes · `3063ab6`
auto-login · `bd8d388` full-power headers/version/install · `1b0bf04` files_read_many · `e246e9d`
live answer streaming.

**This session — the brain:** `7c15f6e` durable memory + persona triad · `b9ef6a9` deepened
(forget tool, deterministic auto-capture, `--memories` view). Live-validated on gpt-5.5 (saved +
recalled facts across separate conversations). Dogfooding fixes: `17ac214` forget over-deletion,
`2d5ac06` near-duplicate dedup, `1cb9ad4` compact-on-open self-heal.

**This session — the hands (files):** `d92ae76` `files_write`/`files_restore` (caution,
backup-before-overwrite undo) + the real CLI preview→confirm consent gate (was always-deny).

**This session — browser computer-use:** `b0c24af` design spec · `da2be00` read slice
(Watchable Sandbox Profile, raw-CDP, a11y perception, default-deny allowlist) · `553ce19`
`browse_click`+`browse_type` (raw Input events, role+name targeting, real wait_for-load) ·
`4d1f2e2` request-level allowlist on click-navigation (CDP Fetch interception). Browser
lifecycle fixes: `032be6b` URL normalization, `06cbc8e` retry-connect/no-orphan/clean-exit,
`05c9aa1` stale-DevToolsActivePort. Live-validated on Wikipedia + Hacker News.

**This session — resilience:** `69cb4d2` intelligent retry of transient model errors.

**This session — containment hardening:** `85ceef4` full default-deny browser egress —
every request (navigations AND subresources: scripts/images/XHR/fetch/beacons) gated by
the allowlist at the CDP Fetch layer, closing the data-exfiltration channel that
navigation-only gating left open. Pure `allowsRequest` predicate; proven live with a
two-hostname loopback spike (allowlisted subresource flows, off-list beacon severed,
page still renders).

**This session — browser robustness for real sites (now COMPLETE):** `8bcba96` `browse_press`
(a key verb — Enter submits a buttonless form/search; pure `keyStroke` keymap) · `c8dbf90`
network-idle waits (read/click/press wait for the network to go quiet before snapshotting, so
JS-rendered content is captured; tracks the `Network` request lifecycle, always settles) ·
`791af17` stale-locator retry (locate re-fetches the a11y tree up to 3× for late-rendering
elements) · `ddf1233` **multi-tab + out-of-process iframes** (browser-level `Target.setAutoAttach`
flatten → every page/OOPIF/new-tab is its own session; perception stitches frame outlines; locate
searches frames + returns the owning session; current page = newest tab; **the egress gate is
re-established on EVERY session** via a session-aware `Fetch` handler, so a new tab/frame is born
gated) · `af579c1` `browse_scroll` + `browse_back` (lazy/infinite content; navigation undo).
Each proven live with headless loopback spikes — including a 6-check spike that perceives a
cross-origin iframe, clicks a button inside it, follows a new tab, and blocks an off-allowlist
frame on a fresh session.

**This session — the trust-UX surface (COMPLETE):** `16bbb8a` activity log (`--activity` — a pure,
human-readable record of every action from the append-only session log; consequential actions marked;
summary tally) · `58547db` `browse_undo` (per-session pre-action URL stack; multi-level; restores the
page before the last click/type/press) · `8b57fba` second-model **Verify** (a fresh verifier call judges
the answer against what was actually done → verified/unverified/contradicted + confidence; fail-safe to
unverified; `AGENT_VERIFY=off`) · `435239c` **kill switch** (AbortSignal through `runTurn`; stops cleanly
between steps + cancels the in-flight model call; Ctrl-C = graceful-then-force; no orphaned browser).

**This session — cross-platform (Step 4, server wire):** `ba2b81e` the daemon's full streaming + consent
+ kill-switch surface over RPC — a persistent SSE `GET /events` channel, fire-and-forget `chat.send`
(returns `{turnId}`; reply + all events stream on the channel), `chat.approve`, `chat.cancel`; the
per-session hub (`src/rpc/turns.ts`, transport-neutral `EventSink`) makes consent kill-switch-aware.
Proven end-to-end through the real HTTP daemon (`src/daemon/streaming.test.ts`). Built spike-first (a
throwaway end-to-end SSE+consent+abort spike proved the primitives — including that a turn parked on
consent is invisible to the driver's loop-top abort check), then TDD'd: the `sse` frame encoder, the
`turns` hub, the two methods, the `/events` route.

**This session — the remote CLI client (Step 4, client side):** `2300cf1` `bun run cli:remote "..."`
drives the agent over the daemon's RPC + SSE channel instead of in-process — `src/cli/daemon-client.ts`
(thin `send`/`approve`/`cancel`/`watch` client + a pure `parseSse`, the inverse of `sseFrame`),
`src/cli/remote.ts` (the entry), and `src/cli/render.ts` + `src/cli/consent.ts` extracted from `chat.ts`
so both clients share the exact rendering + consent UX. Also fixed a latent bug: `bun run daemon` pointed
at the export-only `server.ts` (a silent no-op) → now `src/daemon/main.ts`. Proven live across two OS
processes on the real ChatGPT plan (a real `files_read`+summary turn) + an integration test through the
client lib.

**This session — wire hardening + egress closure:** `14487bf` hardened the daemon wire — one turn per
session (`chat.send` refuses a second send for a busy session instead of clobbering the abort slot),
approval-timeout (a parked consent auto-denies after 5 min, so a vanished client can't wedge a session),
and graceful Ctrl-C at the consent prompt (abortable stdin read → deny + cancel → exit 0, not 130; proven
by reproduction; fixed in both clients) · `bc101fa` closed the last egress residual — a page-layer guard
(`egress-guard.ts`, injected document-start on every session) disables WebRTC and makes `WebSocket`
allowlist-aware, plus `ws:`/`wss:` allowlist parity in `allowsRequest`; verified live in real Chrome
(off-allowlist WS blocked, allowlisted WS allowed, WebRTC disabled).

(Plus doc/handoff commits: `… 2b99a24 0dc3266 d037bb0 58ec76f`.)

## 5. THE V1 BUILD ORDER — the full roadmap (with status)

Posture: **complete-at-launch, incremental-in-construction** — each step fully wired + proven
(immune system enforcing) before the next.

- ✅ **Step 1 — Walking skeleton (DONE):** spine + immune system + one reversible verb
  (find & summarize) end-to-end, plus the real-model path.

- ✅ **Step 2 — THE BRAIN (memory + persona DONE; one tail item open):**
  - ✅ durable memory on by default (`src/memory/`): `bun:sqlite`+FTS5 store
    (remember/search/profile/forget/all), **pure** `buildMemoryContext`, model-driven
    `remember`/`recall`/`forget` tools, deterministic auto-capture backstop, `--memories` view,
    near-dup dedup + self-heal. `AGENT_MEMORY=off` opts out.
  - ✅ the persona triad (`src/persona/`): `Persona {identity, soul, voice}` + **pure**
    `renderPersona` + warm for-everyone defaults + `persona.json` loader. Composed per-turn in
    `runtime/brain.ts`; the pure core never changed.
  - ▶️ **OPEN — provider fallback chain** (preferred→paid→free/local, never a dead end). Scope it
    tight: a composite provider that tries the next on `ProviderAuthError` (and now that retry
    exists, on exhausted-retry transient errors too). Mind the guardrail: don't over-polish
    provider plumbing. (Partially mitigated already: intelligent retry handles transient blips.)

- ✅ **Step 3 — THE HANDS (files + a robust, contained browser DONE; deep-desktop CU is later):**
  - ✅ file actions: `files_write`/`files_restore` behind the consent gate.
  - ✅ browser **read**: `browse_read` (own dedicated Chrome, raw CDP, a11y perception,
    default-deny allowlist before navigation).
  - ✅ browser **actions**: `browse_click` + `browse_type` (caution; target by accessibility
    role+name; real Input events; real wait_for-load via `CdpClient.waitForEvent`). Stayed
    raw-CDP (zero dep); `playwright-core` is the documented upgrade for locator/frame robustness.
  - ✅ request-level allowlist on **click-navigation** (CDP Fetch blocks off-allowlist top-level
    navigations BEFORE they load; `browse_click` reports the block).
  - ✅ intelligent model **retry** (transient 5xx/429/network with backoff; never auth/4xx).
  - ✅ **full default-deny egress** (`85ceef4`) — every request (navigations AND subresources:
    scripts/images/XHR/fetch/beacons) is gated by the allowlist at the CDP Fetch layer, closing
    the data-exfiltration channel that navigation-only gating left open. Pure `allowsRequest`
    (http(s)→must be allowlisted; `about:`/`blob:`/`data:` pass as harmless page-internals; every
    other scheme default-denied). Perception is the a11y tree + text (never screenshots), so
    blocking third-party images/fonts costs zero perception — it only severs the exfil path.
    Proven live with a two-host loopback spike (allowlisted subresource flows, off-list beacon
    blocked, page still renders). **Residual now CLOSED (`bc101fa`, §9):** a page-layer guard
    (`egress-guard.ts`, injected document-start on every session) blocks off-allowlist WebSocket
    (allowlist parity) and disables WebRTC; `allowsRequest` also holds `ws:`/`wss:` to the allowlist.
    Verified live (off-allowlist WS blocked, allowlisted WS allowed, WebRTC disabled).
  - ✅ **press_key/Enter verb** (`8bcba96`) — `browse_press` dispatches one key (Enter submits a
    buttonless form/search); curated default-deny key set (Enter/Tab/Escape/Backspace/Arrow{Up,Down})
    via a pure `keyStroke` keymap; caution-risk, behind consent. Proven live.
  - ✅ **network-idle waiting** (`c8dbf90`) — read/click/press wait for the network to go quiet
    (no in-flight request for 500ms, hard-capped) before snapshotting, so JS-rendered content is
    captured, not a half-built "Loading…" page. Tracks the `Network` lifecycle into an in-flight set;
    always settles (SSE/long-poll just hits the cap). Proven live.
  - ✅ **stale-locator retry** (`791af17`) — `locate` re-fetches the a11y tree up to 3× (250ms apart)
    for elements that render a beat late (non-network: animations, deferred mounts). Proven live.
  - ✅ **multi-tab + out-of-process iframes** (`ddf1233`) — browser-level `Target.setAutoAttach`
    (flatten): every page, every cross-origin OOPIF, and every new tab is its own session, tracked as
    a topology (current page = newest tab). Perception stitches each frame's a11y outline (pure
    `stitchOutline`); `locate` searches the page + its frames and returns the owning session, so
    click/type act in the right frame; a `_blank` click is followed automatically. **Egress is
    re-established on EVERY session** (`setupSession` enables `Fetch`; a session-aware global handler
    replies on the paused `sessionId`) — a new tab/frame is born gated. **Shadow DOM** needs no special
    handling: the flattened a11y tree already includes it. Proven live (6-check spike).
  - ✅ **scroll + browse_back** (`af579c1`) — `browse_scroll` (lazy/infinite content) + `browse_back`
    (navigation undo); both `safe`, both wait for network-idle. Proven live.
  - ✅ **the trust-UX surface (COMPLETE)** — auditable **activity log** (`--activity`, pure `formatActivity`
    over the session log), **browse_undo** (multi-level action undo), second-model **Verify** (`runtime/verify`;
    fail-safe; `AGENT_VERIFY=off`), and a graceful **kill switch** (AbortSignal → clean stop + browser cleanup;
    Ctrl-C graceful-then-force). Proven live + unit/integration tests. See §4 timeline.
  - ✅ **WS/WebRTC egress residual CLOSED** (`bc101fa`, §9) — the page-layer guard + `ws:`/`wss:`
    allowlist parity; verified live. Containment is now complete (HTTP + WS + WebRTC, on every tab + frame).
  - ▶️ **OPEN (later):**
    1. **Deep-desktop computer-use** (the 4-layer engine API→A11y→Vision→Text) — later; browser-first
       covers most "grandpa tasks." Ride the OS substrate; do NOT build a cross-platform sandbox as the moat.
    - **Note:** stayed raw-CDP throughout (zero-dep; egress proven in CDP Fetch; avoids Bun's flaky
      `connectOverCDP`). `playwright-core` remains the documented upgrade IF deeper frame/locator
      robustness is ever needed — adopt behind the `BrowserSession` port, keeping the egress gate intact.
  - **Ceiling honesty (from the research):** ~70–75% on reads/research, ~45–50% on unattended
    multi-step authenticated WRITES. **Buy** captcha/anti-bot (Browserbase/Steel/Bright Data),
    human-in-the-loop for auth walls, treat prompt injection as a permanent design constraint
    (dedicated profile + allowlist + Plan-then-Execute contain the blast radius).

- ▶️ **Step 4 — CROSS-PLATFORM** (server-side wire DONE `ba2b81e`; client + relay remain):
  - ✅ **streaming + consent + kill-switch over RPC** (`ba2b81e`) — the daemon now exposes the four
    turn wires (`onEvent`/`onDelta`/`approve`/`signal`) over the network:
    - **Persistent event channel:** `GET /events?session=<id>` — SSE, token+Host+Origin gated like
      `/rpc`. Sends a `ready` handshake on subscribe, then `event`{kind,data} (each driver step),
      `delta`{text} (streamed answer), `approval_request`{callId,name,risk}, and a final
      `done`{TurnResult} / `error`{message}. Clients use a **header-capable streaming fetch**, NOT the
      bare `EventSource` API (which can't set `Authorization`).
    - **`chat.send` is fire-and-forget:** returns `{turnId, accepted}` immediately; the turn runs in
      the background and streams everything (incl. the reply) on the channel — so it survives a dropped
      send-connection. (The old "returns the reply" contract is gone; a blocking `chat.ask` could be
      added later for simple non-streaming callers.)
    - **`chat.approve`{callId, decision}** settles a parked approval (consent-over-RPC);
      **`chat.cancel`{sessionId}** aborts the active turn (abort-over-RPC). Both are ordinary dispatched
      methods — the generated router and `dispatch→json` shape are unchanged.
    - The per-session hub lives in `src/rpc/turns.ts` (transport-neutral `EventSink`, so `rpc/` never
      depends on the SSE transport) and makes consent **kill-switch-aware** (approve races the reply
      against the abort signal — so cancel unwinds a turn parked on consent). Proven end-to-end through
      the real HTTP daemon in `src/daemon/streaming.test.ts` (stream + consent-gated real file write +
      cancel + channel auth).
  - ✅ **remote CLI client DONE** (`2300cf1`) — `bun run cli:remote "..."` drives the agent over the
    daemon's RPC + SSE channel instead of in-process: opens `/events`, sends `chat.send`, renders the
    live stream with the in-process CLI's exact `printStep`, answers consent with `cliApprove` →
    `chat.approve`, and turns Ctrl-C into `chat.cancel`. `src/cli/daemon-client.ts` is the reusable
    client (`send`/`approve`/`cancel`/`watch` + a pure `parseSse` decoder — the inverse of `sseFrame`);
    `src/cli/render.ts` + `src/cli/consent.ts` are the rendering/consent extracted from `chat.ts` (now
    shared by both). Proven live across two OS processes on the real ChatGPT plan (connect → send →
    gpt-5.5 → files_read → streamed answer → clean exit). (Also fixed: `bun run daemon` pointed at the
    export-only `server.ts` — a silent no-op; now `src/daemon/main.ts`, the real entry.)
  - ▶️ **NEXT — the phone/desktop client + relay.** The **iOS thin client** (PWA → Capacitor) + the
    **relay** (Cloudflare Tunnel default + Tailscale WireGuard fallback; daemon already enforces
    loopback-bind + 32-byte token + Host/Origin allowlist) + the **Windows daemon target** + the
    **watchable sandbox** per OS. `src/cli/daemon-client.ts` is the exact client logic to port. The
    *web* surface still has to settle auth bootstrap, browser Origin policy, and EventSource-vs-fetch
    (the remote CLI sidesteps all three by being a native client; clients must use header-capable
    streaming fetch, not the bare `EventSource` API).
    - **DESIGN BAR (Gabriel, locked): the apps must be STUNNING.** Top-tier, premium consumer UX —
      **design-led, not a dev-tool aesthetic**. This is the adoption play (for everyone, incl. non-technical
      family): the polish is what earns trust and delight. Build the client **design-first** (use the design
      skills — `frontend-design`, `ui-ux-pro-max`, `epic-design`, motion/interaction quality), with the
      Step 5 proactive iOS Home (HeroAsk / WhereYouLeftOff / MorningBriefing) as the showcase surface.
      Applies to BOTH iOS + desktop. (Architecturally the client stays a pure RPC control surface — all
      agent logic lives on the daemon, `daemon-client.ts` is the client brain — which keeps it portable +
      secure + model-agnostic. That's a property, not the headline. The headline is STUNNING.)
    - **DISTRIBUTION (Gabriel, confirmed): a paid Apple Developer account is coming.** → the **macOS app
      will be code-signed + notarized** (a real distributable, not a dev build) and the **iOS app will ship
      on the App Store**. Implication for the architecture: the iOS app is a *thin remote control* for the
      daemon running on the user's Mac/PC (over the relay) — it does NOT do computer-use itself, which keeps
      it App-Store-reviewable; the signed macOS app can be the daemon host + a beautiful local UI. Plan the
      relay + onboarding with App Store review + notarization in mind from the start.
  - **Channel behavior (mostly resolved):** a second `chat.send` to a busy session is **QUEUED** and runs
    after the current turn (chat-like, in order); every event carries a **turnId** so a client renders only
    its own turn (`88b95aa`). A turn parked on consent can't hang a session — the approval **auto-denies
    after a timeout** (`14487bf`). Ctrl-C at the consent prompt stops cleanly (event-based stdin — use
    `./remote` for interactive runs, not `bun run cli:remote`, whose package-script wrapper prints a
    cosmetic 130 on Ctrl-C; `97ce38b`). **Remaining edge:** a late-joining subscriber can catch up on
    completed steps via `session.history` (the JSONL is the durable log) but misses live deltas + the
    in-flight approval prompt — add a "resume from seq N" replay when the persistent app client needs it.

- ▶️ **Step 5 — BREADTH** (not started): voice (push-to-talk + duplex) · skills (consume MCP +
  SKILL.md, progressive disclosure) · the **proactive iOS Home** (HeroAsk, WhereYouLeftOff,
  ProactiveCardDeck, MorningBriefing, FloatingAsk, Widgets/Watch/CarPlay).

- **Later (NOT v1):** the coding agent as an ecosystem app (possibly fixing `wotann`); a
  marketplace (consume, don't produce, in v1).

## 6. WHERE TO NEXT (pick one — recommendations in order)

✅ **Done since this list was written:** **(1) full default-deny browser egress** (`85ceef4`), **(2) the
ENTIRE browser-robustness pass** (press, network-idle, stale-locator retry, multi-tab, OOPIF iframes,
shadow DOM, scroll, back — `8bcba96 c8dbf90 791af17 ddf1233 af579c1`), and **(3) the FULL trust-UX
surface** — activity log, browse_undo, second-model Verify, kill switch (`16bbb8a 58547db 8b57fba
435239c`). All proven live. The agent is now genuinely robust on real sites, contained across every tab
and frame, and **honest + interruptible**. Containment is now COMPLETE (HTTP + WS + WebRTC, §9) and the
wire is HARDENED (one-turn/session, approval-timeout, graceful Ctrl-C — `14487bf`, `bc101fa`).

The agent is at a strong, clean milestone. Remaining viable directions:

1. **Step 4 — cross-platform, CONTINUE** — *Gabriel's chosen NEXT, and the biggest strategic leap. Server
   wire DONE (`ba2b81e`): streaming + consent + kill-switch are all over RPC now — an SSE `/events`
   channel, fire-and-forget `chat.send`, `chat.approve`, `chat.cancel`, proven e2e through the real HTTP
   daemon.* NEXT: a thin client that DRIVES it — start with a **remote CLI client** (dogfoods the whole
   wire, no web/Origin decisions), then iOS/desktop (PWA → Capacitor) + the relay. This is where "for
   everyone, on your phone" gets real.
2. **Finish Step 2 — the provider fallback chain** — *small, completes a step.* Composite provider:
   subscription → API key → (later) local, falling through on auth/exhausted-retry. Tight scope; mind the
   don't-over-polish-plumbing guardrail. Smaller now that retry exists.
3. ✅ **DONE — wire hardened + WS/WebRTC egress residual CLOSED** (`14487bf`, `bc101fa`): one-turn-per-session,
   approval-timeout, graceful Ctrl-C, and the page-layer WS/WebRTC guard (verified live). Containment complete.
4. **Backlog polish** — model + reasoning-effort switching by the user (see §7), stream the API-key
   adapter, a per-request fetch timeout.
5. **De-risk the product (non-code)** — the #1 open risk is real-user validation (will a non-technical
   person let an agent act on their machine?). Concierge tests, a sharper wedge. See §8.

**Current plan (Gabriel's call):** **cross-platform (#1) continuing** — the daemon's streaming + consent +
kill-switch are now over RPC (server side done + tested e2e, `ba2b81e`). The remaining v1 leap is a client
that drives it: a remote CLI client first (makes the whole surface dogfoodable), then iOS/desktop + relay.
Egress, the full browser-robustness pass, and the full trust-UX surface are all done.

## 7. Backlog (smaller items that arose — NOT the roadmap; don't let them crowd out §5/§6)

- **Model + reasoning-effort switching by the user** (Gabriel asked, "later down the line"): let the
  user change model + reasoning effort via natural language ("use a different model", "think harder/faster") OR a
  command/flag. Model is already env-configurable (`AGENT_MODEL`); reasoning is the Responses
  `reasoning:{effort}` param the subscription adapter currently OMITS — add it; NL control = a small
  tool/command mutating session config. A `--fast` flag (low reasoning) shrinks the pre-answer pause.
- **Stream the openai-compatible (API-key) adapter** too (only the subscription streams today).
- **Per-request fetch timeout** on provider calls (the one remaining "could hang" mode — a stalled
  network call; not yet guarded, though retry now covers thrown transient errors).
- **Mid-stream retry duplication:** if a provider streams deltas then fails mid-stream, the retry
  re-streams (duplicate output). Transient errors usually fail PRE-stream so it's rare; guard later
  (e.g., only retry if no deltas emitted, or buffer + dedupe).
- **The "codex" surface:** no Claude/Codex *attribution* in git (DONE — clean, sole author). Separately
  Gabriel may want the codex CLI *dependency* abstracted behind a neutral name (rename `codex-*` files
  + reword earlier commit messages) so a public repo doesn't reveal the mechanism — confirm first (it
  rewrites history).
- **Close the WS/WebRTC egress residual** (from the egress hardening, §9): spike whether CDP Fetch pauses
  WebSocket (`ws:`/`wss:`) upgrades — if not, intercept/deny WS another way; disable WebRTC on the
  dedicated profile (it bypasses the HTTP layer entirely). Do it in the browser-robustness pass.
- **Browser nice-to-haves:** report which blocked domain a click hit (today generic); a "switch to tab N"
  verb (today the agent follows the newest tab); persist a per-user allowlist in `persona.json`/config.
- **Undo a file CREATION** (found dogfooding): `files_restore` restores a prior version, but a freshly-created
  file has none → "No backup found — nothing to undo." Honest, but "undo" of a create should arguably DELETE
  the file. That's more destructive than a restore — **Gabriel's call** before implementing (file deletion via
  "undo" could surprise). Today: `files_write` only backs up on OVERWRITE.
- **Verify evidence is generous** (`5c01c33`): the verifier now gets `clip(result.content, 1000, 8000)` per
  action (~9K chars on a big page read) so it can actually judge groundedness. More tokens per verify call —
  fine for normal use, `AGENT_VERIFY=off` for heavy/quick sessions. A future refinement could send the visible
  text preferentially instead of a head+tail of the whole result.
- **Step 4 channel edges** (server wire `ba2b81e`, all documented in §5 Step 4):
  - **One active turn per session** — a second `chat.send` for the same session replaces the abort slot
    (the old turn keeps running but `chat.cancel` only reaches the newest). v1 assumes one turn at a time per
    session; revisit if concurrent same-session turns are wanted.
  - **Parked-consent + client disconnect = hang** — a turn waiting on `approval_request` whose client
    disconnects without `chat.approve`/`chat.cancel` waits forever (holding the slot). Fix later: an approval
    timeout (auto-deny after N s) and/or cancel a session's turn when its last subscriber drops (favor the
    timeout — a brief reconnect shouldn't cancel).
  - **Late subscriber misses live frames** — `event`/`delta`/`approval_request`/`done` are best-effort live;
    the durable record is the session JSONL (`session.history`). A reconnecting client can replay completed
    steps from history then resume live, but won't see a delta/approval it missed. A future "resume from seq N"
    could bridge it.
  - **`chat.send` no longer returns the reply** — by design (fire-and-forget; the reply is the `done` event).
    If a blocking "ask → reply" RPC is ever wanted (cron/scripts, safe-only turns), add a `chat.ask` that awaits.

## 8. Open product decisions (Gabriel's — not code-blocking)

- **Lead persona:** tech-comfortable-bridge user vs straight-to-non-technical.
- **Brand:** keep Norse/WOTANN or a warmer mass-market name (keep the two-name discipline). The persona
  default `name` is intentionally empty pending this.
- **Memory privacy:** local-plaintext auditable vs encrypted cloud sync.
- **De-risking still owed:** (1) **real-user validation** — the #1 risk; will a non-technical person let
  an agent act on their machine/accounts? (2) a sharper wedge ("everything for everyone" is too broad);
  (3) concrete v1 security/egress policy (now partly built — allowlist + nav-gating); (4) business-model
  unit economics (zero-setup + user-paid model access).

## 9. Verified facts & caveats (apply the fact-reliability rule)

- **ChatGPT-subscription protocol is VOLATILE** (verified from openai/codex 0.131.0 + live runs;
  Engram `reference/codex-chatgpt-protocol`). Re-verify endpoint/headers/`client_id`/refresh on CLI
  upgrades. Tool names must match `^[a-zA-Z0-9_-]+$` (no dots) — the registry enforces it.
- **Subscription availability/revocation risk:** heavy automated use got the token revoked twice
  (`token_revoked`), and a live run hit a transient **503** from the endpoint. Client-faithful headers +
  gentler use + the new retry REDUCE pain but do NOT eliminate it on an undocumented endpoint. The
  guaranteed-safe heavy/reliable path is a **raw API key** (`OPENAI_API_KEY` → openai-compatible adapter).
  Architecture is provider-neutral precisely so this isn't fatal. Engram `model-access/subscription-revocation-risk`.
- **Browser facts are volatile** (2026 fast-moving): the security evidence (real-browser agents all
  hijacked by prompt injection; Operator's isolated model is the safe one), the a11y-first perception
  consensus, and the Bun+CDP gotchas are well-sourced in the browser spec + Engram — but re-verify
  Playwright/Chrome version behaviors and benchmark numbers at build time.
- **Browser egress containment — verified live across tabs + frames; residual now CLOSED** (`85ceef4`,
  `ddf1233`, `bc101fa`): proven with loopback spikes — an off-allowlist `<img>` beacon was blocked at the CDP Fetch
  layer while an allowlisted same-origin subresource loaded and the page rendered; and on a fresh session
  an off-allowlist **cross-origin iframe** was blocked too. **Verified:** HTTP(S) requests
  (navigations/scripts/images/XHR/fetch/beacons) to off-allowlist hosts are blocked before they leave the
  machine, on **every** page, new tab, and OOPIF frame (the gate is re-established per-session via
  `setupSession`; one session-aware `Fetch` handler replies on the paused `sessionId`). **NOW ALSO CLOSED
  (`bc101fa`):** the WebSocket + WebRTC residual — CDP Fetch doesn't reliably pause `ws:`/`wss:` upgrades
  and never sees WebRTC (peer-to-peer/UDP), so a page-layer guard (`egress-guard.ts`, injected at
  document-start on every session via `Page.addScriptToEvaluateOnNewDocument`) makes `WebSocket`
  allowlist-aware (HTTP parity) and disables `RTCPeerConnection` + vendor variants. `allowsRequest` also
  now holds `ws:`/`wss:` to the host allowlist. **Verified live** in real headless Chrome through the real
  `BrowserSession`: off-allowlist WS blocked, allowlisted WS allowed, WebRTC disabled.
- **Model access** (subscription-first; OpenAI + Anthropic plan paths only for now) verified 2026-06-02;
  the Anthropic plan-credit path was scheduled June 15, 2026 — re-check. See `project-model-access-constraint.md`.

## 10. Standing guardrails (Gabriel's confirmed preferences — DO NOT violate)

- **No Claude/Codex authorship attribution in git/GitHub — EVER.** History is 100% Gabriel Vuksani,
  zero AI trailers; keep it that way. No `Co-Authored-By`, no "Generated with", nothing.
- **Don't lose sight of the product:** a personal agent for everyone. Provider plumbing is means, not end.
- **Immutable data · many small files (≤800 lines, CI-enforced) · TDD (RED→GREEN→REFACTOR) ·
  research-before-coding · prove features live before claiming done.**
- **Fact-reliability:** trust the decisions, verify the cited facts (esp. anything about undocumented
  endpoints or the fast-moving browser space). Spike risky assumptions before building (see how the
  read slice, action slice, and Fetch interception were each spike-proven first).
- **Hooks:** when a safety/config hook false-positives on a legitimate action, remove the specific
  obstruction and continue — don't keep asking (`feedback-remove-obstructing-hooks.md`). Keep genuinely
  protective hooks (e.g. `dangerous-command-guard` blocked `rm -rf`; `block-no-verify`).
- **Full autonomy:** the user says WHAT, you decide HOW; commit at logical milestones (no attribution).
  Surface a real fork (genuinely different directions/consequences) for the user; otherwise proceed.

## 11. Verify / run

```sh
bun run verify     # gen + strict typecheck + immune system + 285 tests (the full gate)

bun run cli "..."  # subscription-first; auto-signs-you-in; streams live; remembers you; writes files +
                   #   reads/clicks/types/scrolls the web (confirmation + allowlist); verifies its own
                   #   answer; retries transient errors; Ctrl-C stops it gracefully (no orphaned browser)
bun run cli "Read en.wikipedia.org/wiki/Bun_(software) and summarize it"   # browser-read (own Chrome window)
bun run cli --memories            # show exactly what the agent remembers about you, then exit
bun run cli --activity [--session <id>]   # show what the agent DID (a session, or the latest), then exit
bun run cli --demo "..."          # keyless scripted demo (no model)
bun run daemon                    # secure loopback RPC daemon

# Knobs (env):
AGENT_MEMORY=off                  # disable durable memory (persona stays)
AGENT_VERIFY=off                  # disable second-model answer verification (on by default; +1 call per tool-turn)
AGENT_BROWSER=off                 # disable the browser; AGENT_BROWSER_HEADLESS=1 hides the window
AGENT_BROWSER_ALLOWLIST="a.com,b.com"   # sites the browser may visit + load ANY subresource from (default-deny
                                        #   at the request layer; off-list CDN assets are blocked — add their host;
                                        #   wikipedia/example allowed by default)
AGENT_CHROME_PATH=/path/to/chrome       # explicit Chrome (else auto-detected)
AGENT_MODEL=gpt-5.5  AGENT_MAX_MODEL_CALLS=300          # model (gpt-5.5 is the default) + the runaway backstop
OPENAI_API_KEY=sk-...             # API-key path (no revocation/outage risk, heavy use)
AGENT_WORKSPACE=/path  AGENT_HOME=/path/.agent          # where it reads/writes + stores state
```

## 12. Known limitations / gotchas

- `expect(...).rejects.toThrow()` lines show a benign LSP hint ("await has no effect") — a tsserver
  false-positive, NOT a `tsc` error; `bun run typecheck` is clean. Don't remove those awaits.
- The browser waits for `load` then **network-idle** (no in-flight request for 500ms, capped) before
  snapshotting, and `locate` retries for late elements — robust on JS sites. Still time-bounded: a page
  that never goes idle (constant polling/animation network) hits the cap and snapshots anyway; the model
  can re-read or `browse_scroll`. `browse_type` keeps a fixed 150ms settle.
- **Multi-tab:** "current page" is always the newest tab and a `_blank` click is followed automatically.
  There's no explicit "switch to tab N" verb yet; closing the current tab falls back to the previous. One
  active tab at a time is the working model.
- **Iframes:** cross-origin frames are perceived (stitched into the outline as `[iframe N]`) and actionable
  (`locate`/click/type route to the frame's session; coordinate-clicks work inside OOPIFs — verified). Frame
  content comes via the a11y outline, not the main `innerText` (cross-origin `innerText` is inaccessible).
  Edge: if multiple tabs each had live frames, perception could include a background tab's frames — rare in
  agent flows; documented, not yet attributed via `Page.getFrameTree`.
- **Headed-mode input needs focus emulation** (dogfood case, fixed `9b0d949`): synthetic CDP keyboard input
  (`Input.insertText` + Enter) is silently dropped when a HEADED window lacks OS keyboard focus (the user is
  in their terminal watching). `setupSession` now sets `Emulation.setFocusEmulationEnabled({enabled:true})` per
  session so the page is treated as focused WITHOUT stealing OS focus. Headless is implicitly focused, so this
  bug only shows headed — **test browser features in BOTH modes.** Clicks were unaffected (mouse needs no focus).
- Concurrent CLI runs share one dedicated browser profile (`.agent/browser-profile/`, gitignored);
  the launch deletes a stale `DevToolsActivePort` but two simultaneous browser turns on one profile
  could still contend (one CLI at a time is the v1 assumption; the daemon keeps one session).
- The browser CLI closes Chrome in a `finally` + the CLI force-exits; if you add long-lived flows,
  ensure `session.close()` is still called.
- All `.agent/` runtime state (sessions, memory.db, browser-profile, token) is gitignored.
