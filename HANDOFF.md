# HANDOFF — Personal AI Agent (implementation continuation)

**Date:** 2026-06-03 · **Status:** A real, usable personal computer-use agent. It
**remembers you** (durable memory + persona), **edits your files** reversibly, and
**operates its own browser** — reading, clicking, and typing on live sites — where
**every request is gated by a full default-deny egress firewall** at the request layer,
all behind a preview→confirm→undo consent gate, and it **retries transient model
failures** intelligently. Provider-neutral spine, live immune system. **34 commits on
`main`, sole-authored by Gabriel Vuksani (zero AI attribution), 250 tests green,
`bun run verify` clean, working tree clean.** Latest feature: `85ceef4` (full
default-deny browser egress). Read this whole file before doing anything.

---

## Kickoff prompt (paste into the fresh session)

```text
Read HANDOFF.md, then continue.

We are building a personal AI agent that lives on your computer and does things for you —
a better Hermes Agent + OpenClaw, for EVERYONE (tech geek to non-technical grandparent).
Cross-platform and model-agnostic by architecture. NOT a coding tool in v1; a coding agent
is a later ecosystem app.

Already built and live-validated on the user's real ChatGPT-plan model: durable memory +
persona ("the brain"), reversible file edits, and a contained browser the agent reads/
clicks/types with. The spine is clean (functional core / imperative shell), the immune
system (bun run check) is live, and the git history has ZERO AI attribution — keep it that way.

Pick the next move from HANDOFF.md §6 "WHERE TO NEXT" (or whatever the user names). Standing
rules: trust the decisions, VERIFY cited facts (browser/protocol facts are volatile), immutable
data, many small files (≤800 lines, CI-enforced), TDD, research-before-coding, prove features
live before claiming done. The user says WHAT; you decide HOW.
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
  browser/   browser computer-use: cdp (tiny CDP-over-WebSocket client), session (Bun.spawn Chrome,
             lazy), perception (pure a11y-tree → outline; findTarget; boxCenter), allowlist (pure,
             default-deny), tools (browse_read safe; browse_click/browse_type caution)
  sessions/  append-only JSONL event log (source of truth + audit trail)
  providers/ neutral ModelProvider: scripted, openai-compatible, chatgpt-subscription, + factory
  runtime/   driver (interprets NextStep, risk-gated approval, live onEvent/onDelta, intelligent
             retry), brain (composeSystemPrompt = persona + operational + memory), retry (pure classifier)
  rpc/       protocol + GENERATED dispatcher (router is data); methods health/chat.send/session.history
  daemon/    loopback-only HTTP server, 32-byte token, Host/Origin allowlist
  cli/       the desktop chat client (args, chat) — streaming, consent prompts, --memories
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

(Plus doc/handoff commits: `0a94b8a 82f97d7 486f412 196d0bf 7a16764 b842c02 00877cb 2b99a24 0dc3266`.)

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

- 🟡 **Step 3 — THE HANDS (file + browser actions DONE; deeper CU + hardening open):**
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
    blocked, page still renders). **Residual (unproven, see §9):** CDP Fetch may not pause
    WebSocket upgrades, and WebRTC can bypass the HTTP layer entirely — `ws:`/`wss:` are denied by
    the predicate but not yet verified at the wire; WebRTC is unaddressed.
  - ▶️ **OPEN, in priority order:**
    1. **Robustness for real sites** — multi-tab, iframes, shadow DOM, retry-on-stale-locator,
       `wait_for(networkidle)` not just load. This is where `playwright-core` would earn its
       weight (adopt it behind the `BrowserSession` port; with `channel:'chrome'` it downloads no
       browser binary; mind Bun's flaky `connectOverCDP` — pass the resolved `ws://` URL). **Note:**
       whatever drives the browser, preserve the full default-deny egress gate (route through CDP
       Fetch or an equivalent request interceptor — don't regress containment for convenience).
    2. **A `press_key`/Enter verb** (submit a form without a button), and a `scroll`/`wait_for` verb.
    3. **The trust-UX surface** — always-visible Activity log, one-tap kill switch, a second-model
       "Verify" surfaced as confidence (the research's recommendation), undo for browser actions.
    4. **Deep-desktop computer-use** (the 4-layer engine API→A11y→Vision→Text) — later; browser-first
       covers most "grandpa tasks." Ride the OS substrate (MXC/Virtualization.framework/Agent
       Workspaces); do NOT build a cross-platform sandbox as the moat.
  - **Ceiling honesty (from the research):** ~70–75% on reads/research, ~45–50% on unattended
    multi-step authenticated WRITES. **Buy** captcha/anti-bot (Browserbase/Steel/Bright Data),
    human-in-the-loop for auth walls, treat prompt injection as a permanent design constraint
    (dedicated profile + allowlist + Plan-then-Execute contain the blast radius).

- ▶️ **Step 4 — CROSS-PLATFORM** (not started; the daemon/RPC backend is already built for it):
  - Make the daemon's `chat.send` **stream** over RPC (today onEvent/onDelta are CLI-local;
    the daemon returns one final reply). An app needs an SSE/WebSocket event channel.
  - Make **consent an RPC request** (today `cliApprove` reads stdin; an app shows a dialog and
    replies). Keep the approval decision a clean data boundary.
  - **Windows daemon target** + **iOS thin client** (PWA → Capacitor) + the **relay**
    (Cloudflare Tunnel default + Tailscale WireGuard fallback; daemon already enforces
    loopback-bind + 32-byte token + Host/Origin allowlist) + the **watchable sandbox** per OS.

- ▶️ **Step 5 — BREADTH** (not started): voice (push-to-talk + duplex) · skills (consume MCP +
  SKILL.md, progressive disclosure) · the **proactive iOS Home** (HeroAsk, WhereYouLeftOff,
  ProactiveCardDeck, MorningBriefing, FloatingAsk, Widgets/Watch/CarPlay).

- **Later (NOT v1):** the coding agent as an ecosystem app (possibly fixing `wotann`); a
  marketplace (consume, don't produce, in v1).

## 6. WHERE TO NEXT (pick one — recommendations in order)

✅ **Done since this list was written (was #1): harden browser egress (full default-deny)** —
shipped in `85ceef4` (see §5 Step 3). The data-exfiltration vector navigation-gating left open is
closed and proven live. One residual remains (WebSocket/WebRTC — see §9); fold it into a robustness
pass, not a separate effort.

The agent is genuinely capable and at a clean milestone. Remaining viable directions:

1. **Browser robustness for real sites** — *highest product value for "it actually works."* Multi-tab,
   iframes, shadow DOM, stale-locator retry, `wait_for(networkidle)` waits, a `press_key`/Enter verb.
   Likely the moment to adopt `playwright-core` behind the `BrowserSession` port — **keep the full
   default-deny egress gate intact through its request interceptor.** Also the place to close the
   WS/WebRTC egress residual. (Step 3 items #1–#2.)
2. **Finish Step 2 — the provider fallback chain** — *small, completes a step.* Composite provider:
   subscription → API key → (later) local, falling through on auth/exhausted-retry. Tight scope;
   mind the don't-over-polish-plumbing guardrail. Now smaller because retry already exists.
3. **Step 4 — start cross-platform** — *biggest strategic leap.* Make the daemon stream + consent-over-RPC
   first (Step 4 bullet 1–2), then a thin iOS/desktop client. The backend is ready; this is where
   "for everyone, on your phone" becomes real.
4. **The trust-UX surface** — Activity log + kill switch + browser-action undo + second-model Verify.
   Strengthens the #1 adoption story (trust) and is needed before real-user validation.
5. **Backlog polish** — model + reasoning-effort switching by the user (see §7), stream the API-key
   adapter, a per-request fetch timeout.
6. **De-risk the product (non-code)** — the #1 open risk is real-user validation (will a non-technical
   person let an agent act on their machine?). Concierge tests, a sharper wedge. See §8.

**My recommendation:** if continuing to build, **#1 (browser robustness)** — make the most-used
capability actually work on messy real sites (and close the WS/WebRTC egress residual there), likely by
adopting `playwright-core` behind the `BrowserSession` port. **#3 (cross-platform)** is the bigger
strategic bet when ready. But it's Gabriel's call; this is a strong place to pause too.

## 7. Backlog (smaller items that arose — NOT the roadmap; don't let them crowd out §5/§6)

- **Model + reasoning-effort switching by the user** (Gabriel asked, "later down the line"): let the
  user change model + reasoning effort via natural language ("use gpt-5.4", "think harder/faster") OR a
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
- **Browser nice-to-haves:** report which blocked domain a click hit (today generic); show a thumbnail/
  screenshot in the activity log; a `browse_back` verb; persist a per-user allowlist in `persona.json`/config.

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
- **Browser egress containment — verified live, with a known residual** (`85ceef4`): proven with a
  loopback two-host spike — an off-allowlist `<img>` beacon was blocked at the CDP Fetch layer while an
  allowlisted same-origin subresource still loaded and the page rendered. **Verified:** HTTP(S)
  subresources (scripts/images/XHR/fetch/beacons) to off-allowlist hosts are blocked before they leave
  the machine. **NOT verified / residual:** whether CDP Fetch actually pauses **WebSocket** (`ws:`/`wss:`)
  upgrade handshakes — the `allowsRequest` predicate *denies* them, but wire-level interception is
  unproven; and **WebRTC** data channels can open peer connections that bypass the HTTP layer entirely
  (unaddressed). A determined prompt-injected page could still attempt WS/WebRTC exfil. Close this in the
  robustness pass: verify WS interception with a spike, and consider disabling WebRTC (Chrome flag /
  `WebRTCIPHandlingPolicy`) on the dedicated profile.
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
bun run verify     # gen + strict typecheck + immune system + 246 tests (the full gate)

bun run cli "..."  # subscription-first; auto-signs-you-in; streams live; remembers you;
                   #   writes files + reads/clicks/types the web (with confirmation + allowlist);
                   #   retries transient model errors
bun run cli "Read en.wikipedia.org/wiki/Bun_(software) and summarize it"   # browser-read (own Chrome window)
bun run cli --memories            # show exactly what the agent remembers about you, then exit
bun run cli --demo "..."          # keyless scripted demo (no model)
bun run daemon                    # secure loopback RPC daemon

# Knobs (env):
AGENT_MEMORY=off                  # disable durable memory (persona stays)
AGENT_BROWSER=off                 # disable the browser; AGENT_BROWSER_HEADLESS=1 hides the window
AGENT_BROWSER_ALLOWLIST="a.com,b.com"   # sites the browser may visit + load ANY subresource from (default-deny
                                        #   at the request layer; off-list CDN assets are blocked — add their host;
                                        #   wikipedia/example allowed by default)
AGENT_CHROME_PATH=/path/to/chrome       # explicit Chrome (else auto-detected)
AGENT_MODEL=gpt-5.4  AGENT_MAX_MODEL_CALLS=300          # model + the runaway backstop
OPENAI_API_KEY=sk-...             # API-key path (no revocation/outage risk, heavy use)
AGENT_WORKSPACE=/path  AGENT_HOME=/path/.agent          # where it reads/writes + stores state
```

## 12. Known limitations / gotchas

- `expect(...).rejects.toThrow()` lines show a benign LSP hint ("await has no effect") — a tsserver
  false-positive, NOT a `tsc` error; `bun run typecheck` is clean. Don't remove those awaits.
- The browser uses a fixed settle for `browse_type` (150ms) and a capped `wait_for(load)` for
  read/click (8s / 1.5s) — slow navigations may snapshot early; the model can re-read. `networkidle`
  is the upgrade.
- Concurrent CLI runs share one dedicated browser profile (`.agent/browser-profile/`, gitignored);
  the launch deletes a stale `DevToolsActivePort` but two simultaneous browser turns on one profile
  could still contend (one CLI at a time is the v1 assumption; the daemon keeps one session).
- The browser CLI closes Chrome in a `finally` + the CLI force-exits; if you add long-lived flows,
  ensure `session.close()` is still called.
- All `.agent/` runtime state (sessions, memory.db, browser-profile, token) is gitignored.
