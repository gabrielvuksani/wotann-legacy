# Browser Computer-Use — the "Watchable Sandbox Profile" (v1 design)

> Date: 2026-06-03 · Status: design, ready to build (pending Gabriel's nod). Implements
> **Step 3 of the v1 build order** ("port the hands" → deep computer-use). Grounded in
> three parallel research threads (Codex internals, the best-of-both-worlds architecture,
> and the 2026 computer-use frontier) — all of which converged. Facts here are volatile
> (this field moves monthly); re-verify benchmark numbers and protocol details at build.

## Goal

Give the agent a **browser it can use to do things on the user's behalf** — book, fill,
research, act on the user's logged-in accounts — for everyone, with trust as a structural
guarantee. Browser-first (covers a huge share of "grandparent tasks"); deep-desktop later.

## How deep can this realistically go (the honest ceiling)

The 2026 evidence sets expectations precisely:
- **Reads / research on the real web: ~70–75%** success for SOTA agents.
- **Unattended multi-step *authenticated writes*: ~45–50%** (Web Bench: best automated
  agent 66% overall, best write score ~47%). Plan for human-in-the-loop on writes.
- A **1–2 person team can absolutely build** a reliable read/research + form-fill assistant
  on cooperative and logged-in sites **on top of a frontier model + a11y scaffolding**. We
  do **not** train a model or build perception from scratch — that's a solved, open problem.
- The reliability cliffs (do **not** try to solve these ourselves): **auth walls** (the #1
  blocker), **captchas / bot-detection** (behavioral scoring before any puzzle — buy it:
  Browserbase/Steel/Bright Data, or ride Web Bot Auth as it matures), **dynamic pages**, and
  **prompt injection** (a permanent design constraint, not a bug to fix).

## The architecture: "Watchable Sandbox Profile"

The agent drives its **own dedicated, visible Chrome window** with a **separate persistent
profile** (`~/.agent/browser-profile/`, chmod 700) that holds **only the user's authorized
logins** (one-time interactive sign-in). Never the user's real default profile; never an
extension in the user's live browser; never `--remote-debugging-port` on the default
profile. It is **OpenAI Operator's model, brought local**, fitted to our existing
preview→confirm→undo gate + JSONL activity log + kill switch.

### Why this exact shape (the load-bearing security finding)

`★` Every 2026 product that acted in the user's **real** browser/profile was hijacked by
indirect prompt injection — Claude-in-Chrome (ShadowPrompt zero-click, ~3M users;
31.5% per-attempt hijack pre-safeguard), Perplexity Comet (account takeover; zero-click
`file://` theft). The **only** product that avoided this class *structurally* is Operator —
because it runs its **own isolated browser** and **hands sensitive control back to the
human**. Same-origin/CORS don't help (the agent is a confused deputy); adaptive attacks beat
filters >85%. So the design **assumes the agent will be hijacked** and contains the blast
radius. The dedicated profile gives real-account *power*; the isolation + visible window +
code-level containment give *safety*. That is the genuine best-of-both-worlds — "your real
browser + isolation" is the trap, not the solution.

## The five components

1. **Browser** — a dedicated **headed** Chrome via `channel:'chrome'` (reuses the installed
   Chrome, no 150 MB download) + a persistent `--user-data-dir`. Visible window the user can
   watch; **one-tap kill switch** terminates the subprocess.
2. **Login** — **one-time interactive sign-in** into that profile (sessions persist forever).
   For passwords / payments / OTP / CAPTCHA the agent **pauses and hands the keyboard to the
   human** — it never sees secrets. Authority is scoped to exactly the accounts the user
   deliberately authorized (the single biggest lever on blast radius).
3. **Perception** — **accessibility "Snapshot+Refs" first**: `page.ariaSnapshot()` (a compact
   YAML role tree: role + accessible name + key attrs; ~hundreds–thousands of tokens) with a
   stable `ref` per interactive element; the model targets elements **by ref / `getByRole`,
   never by pixel**. Re-snapshot after navigation (refs invalidate). **Screenshot + zoom is a
   fallback** for canvas/custom widgets and visual verification — off the hot path (a
   screenshot ≈ ~50× the tokens). A `get_page_text` path for cheap article reading. (This is
   the pattern Codex, Playwright-MCP, browser-use, Atlas, and Claude-in-Chrome all converge on.)
4. **Containment — make it code, not LLM judgment** (this is where our trust model earns its
   keep): a **default-deny domain allowlist enforced at the navigation/request layer OUTSIDE
   the model** (so a hijacked model can't talk its way past it); **Plan-then-Execute** (commit
   the action sequence from the *user's* request before reading any page — injected "now email
   everyone" is never in the plan); **page content is untrusted data, never instructions**; and
   **snapshot-versioned actions** (an action on a stale ref fails safe and forces a re-snapshot).
5. **Action + consent** — ref-based `navigate / click / type / select / scroll / wait_for /
   extract` (+ batched multi-field form fill). **Reads are `safe`; every state-changing action
   is `caution`**, gated by the **same** preview→confirm→undo path we built for `files_write` —
   no new trust machinery. `wait_for(condition)`, never `sleep`. **No-double-retry**: on
   failure, re-perceive and try a *different* approach. **Self-verify** consequential steps.

## Bun / TypeScript build path (with the verified gotchas)

- **Target API:** Playwright `launchPersistentContext({ headless:false, channel:'chrome',
  userDataDir })` — the canonical "isolated + watchable + persistent logins" path.
- **Two Bun gaps (verified):** (1) Playwright's *native* launch is flaky under Bun (extra
  child_process pipes; `bun build --compile` broken); (2) `connectOverCDP(http://…)` fails at
  the internal `/json/version` fetch under Bun.
- **The path that threads both needles:** spawn Chrome ourselves with **`Bun.spawn`**
  (`--remote-debugging-port=0 --user-data-dir=<dedicated> --no-first-run
  --no-default-browser-check`), read `webSocketDebuggerUrl` from
  `http://127.0.0.1:<port>/json/version` ourselves, then `chromium.connectOverCDP(wsUrl)` with
  the resolved `ws://` URL (bypasses the failing fetch). If Bun stays flaky, run *only* the
  Playwright control process under **Node**, hidden behind a `BrowserSession` port so
  `core/`/`runtime/`/`rpc/` never learn the runtime differs.
- **Dependency strategy (honest):** ship the **read slice with ZERO new dependency** — raw CDP
  over **Bun's native `WebSocket`** (`Page.navigate` + `Accessibility.getFullAXTree`); we
  already spawn the Codex CLI, so spawning Chrome is the same move. Adopt **`playwright-core`**
  only when we add click/type (its auto-wait/locators/frames earn the weight; with
  `channel:'chrome'` it downloads no browser binary). The one real dep, deferrable past v1.

## v1 FIRST SLICE — `browse_read` (read-only, scales by addition)

A single tool registered in the typed registry at **`safe`** risk:
1. ensure the dedicated-profile Chrome is up (lazy-launch the `BrowserSession`),
2. `navigate(url)` — **rejected if `url`'s domain isn't on the allowlist**,
3. return `{ title, ariaSnapshot, visibleText }`.

No clicks, no typing, fully auditable, logged like every other step. **It scales by addition,
not rewrite:** later `browse_click` / `browse_type` are `caution` verbs that target
`getByRole(...)` nodes from the *same* snapshot, gated by the consent path we already have.

### Module shape (provider-neutral, shell-side)

```
src/browser/
  session.ts     BrowserSession port: launch (Bun.spawn Chrome) / connect / close / kill
  cdp.ts         minimal CDP-over-WebSocket client (zero-dep) for the read slice
  perception.ts  ariaSnapshot / a11y-tree → compact text; visibleText extraction
  allowlist.ts   pure domain allowlist check (default-deny), enforced before navigate
  tools.ts       browse_read (safe) [+ later browse_click/browse_type as caution]
  index.ts       barrel
```
Wired into `index.ts` (composition root) like memory/persona; nothing enters `core/`.
The activity stream (snapshots/previews) flows through the existing `onEvent` log so a future
GUI/iOS client can render it (app-readiness — see HANDOFF on the daemon-as-app-backend).

## Scope — explicitly OUT (buy or defer; do not build)

- **Captcha / bot-evasion / stealth** — a maintenance treadmill; buy a managed browser later.
- **Auth-wall solving** — human-in-the-loop instead.
- **Model training / custom vision model** — use a frontier model + a11y scaffolding.
- **Full-OS pixel computer-use** — the later deep-desktop phase (API→A11y→Vision→Text).
- **Dual-LLM / quarantined-reader** — stronger injection defense; v2, when we touch high-risk
  accounts (CaMeL-style ≈ 67% on AgentDojo; heavier).
- **WebMCP** (sites exposing structured tools to in-page agents) — emerging (Chrome origin
  trial); watch it, don't bet v1 on it.

## Done means

`bun run verify` green with the read slice tested, and a live turn where the agent opens its
own visible Chrome, navigates an allowlisted page, and returns its accessibility snapshot +
text — proven, not asserted. Then actions (click/type) land behind the consent gate next.

## Verified vs volatile

VERIFIED: the security pattern (isolation + containment + human-handback) and the a11y-first
perception consensus are strongly multi-sourced; the Bun gaps + the `Bun.spawn`→`connectOverCDP`
workaround are from concrete issue reports; `accessibility.snapshot()` is removed, `ariaSnapshot()`
is the successor. VOLATILE (re-verify at build): benchmark percentages, Playwright/Chrome version
behaviors, Web Bot Auth adoption, Codex protocol specifics, and any vendor self-reported numbers.
