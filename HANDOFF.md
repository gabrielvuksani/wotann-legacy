# HANDOFF — Personal AI Agent (implementation continuation)

**Date:** 2026-06-03 · **Status:** Walking skeleton + **the brain** (durable memory + persona) + **the hands** — reversible `files_write`/`files_restore` AND **browser computer-use**: the agent opens its *own* dedicated Chrome and **reads, clicks, and types** over raw CDP (zero-dep, accessibility-tree perception, real Input events), behind a **default-deny domain allowlist enforced at the request layer** (off-allowlist navigations — incl. clicked links — are blocked before they load, via CDP Fetch) + the preview→confirm→undo consent gate. Model calls **intelligently retry transient errors** (5xx/429/network; not auth/4xx). All built, wired, **proven end-to-end**; live-validated on real gpt-5.5 (brain + browser read/click/type on Wikipedia; several dogfooding bugs found + fixed). ~30 commits on `main`, **246 tests green**, `bun run verify` clean, working tree clean. Latest: `4d1f2e2`.

---

## Kickoff prompt (paste into the fresh session)

```text
Read HANDOFF.md, then continue.

We are building a personal AI agent that lives on your computer and does things for you — a better Hermes Agent + OpenClaw, for EVERYONE (tech geek to non-technical grandparent). Cross-platform and model-agnostic by architecture. NOT a coding tool in v1; a coding agent is a later ecosystem app.

The walking-skeleton spine is built and a real model works end-to-end via the user's ChatGPT subscription (auto-login + live streaming). Do NOT keep polishing the provider/subscription plumbing — that was to enable testing. The actual next step is the v1 build order: "port the brain" (durable memory on by default + the personality triad). See HANDOFF.md §6 for the full roadmap and §8 for the small backlog.

Audited rules: trust decisions, verify cited facts (the protocol/endpoint facts are VOLATILE). No Claude/Codex authorship attribution in git ever. Immutable data, many small files, TDD. The immune system (bun run check) is live — respect it.
```

---

## 1. What this is (don't lose sight)

A **personal computer-use agent for everyone** — the better Hermes + OpenClaw. Wins on adoption: setup (one tap, no keys), security (structural, not prompt wording), trust (preview/confirm/undo, honest failures, activity log), memory (durable, on by default). Cross-platform Mac/Win/iOS is the ambition; the daemon is the source of truth, the phone is a thin control surface.

The last several sessions added a real model path (ChatGPT subscription) so it can be **tested with a real frontier model at zero extra cost**. That is plumbing in service of testing — **not** the product. The next agent should re-center on the v1 build order (§6), starting with memory + persona.

## 2. Read these for full context

- **`docs/handoffs/2026-06-02-research-and-design.md`** — the PRIOR audited handoff (READ IT): the vision correction, the four adoption wins, the MXC/OpenShell substrate pivot, §10 brutal gaps, the FACT-RELIABILITY rule, and the build-safe-next-step that produced the skeleton.
- **`docs/superpowers/specs/2026-06-02-personal-agent-v1-design.md`** — the v1 build-from spec (greenfield spine + wotann port plan + the §5 build order).
- **`docs/superpowers/specs/2026-06-02-brain-memory-persona-design.md`** — the brain design (memory + persona), grounded in the wotann recon; the corrected 3-layer model, the scope (in/out), the integration seam, and the recon-derived port order.
- **`docs/superpowers/specs/2026-06-03-browser-computer-use-design.md`** — browser computer-use (the "Watchable Sandbox Profile"): the security evidence (why NOT the user's real browser), the architecture, the honest capability ceiling, the Bun/CDP build path + gotchas, and the read→actions slice plan. Synthesis of three research threads (also in Engram).
- **`docs/research/2026-06-02-corrected-strategy.md`** — strategy (personal-agent market, differentiation, risks). Facts verification-gated.
- **`README.md`** + **`DECISIONS.lock.md`** — the code's own layout + the locked, machine-enforced invariants.
- **Auto-memory** (`~/.claude/projects/-Users-gabrielvuksani-Projects-agentic-agent/memory/`): `project-north-star.md`, `project-walking-skeleton-built.md`, `project-model-access-constraint.md`, `feedback-remove-obstructing-hooks.md`, `MEMORY.md`.
- **Engram** (`mem_search`): `reference/codex-chatgpt-protocol`, `model-access/subscription-revocation-risk`, `implementation/walking-skeleton`, `vision/north-star`.

## 3. What's built (the code)

Clean Bun + TypeScript (strict), zero god-files, immune system from commit #1. Layout in `README.md`. The spine: `core/` (pure reducer + NextStep ADT) · `sessions/` (append-only JSONL audit log) · `tools/` (registry + risk + path-confinement + `files_search`/`files_read`/`files_read_many`/`files_list`, all read-only/safe) · `providers/` (neutral `ModelProvider`: scripted, openai-compatible, **chatgpt-subscription**) · `runtime/` (driver: interprets NextStep, risk-gated approval, live `onEvent`/`onDelta`) · `rpc/` (protocol + generated dispatcher) · `daemon/` (loopback + 32-byte token + Host/Origin allowlist) · `cli/` · `config/`. Immune system in `scripts/` (≤800 lines, wired-or-deleted, core-purity, dispatcher-fresh, decision-lock).

## 4. What was added THIS session (commit → what)

- `675d6e8` — ChatGPT-subscription provider (Responses API via the Codex token), verified live against gpt-5.5.
- `465b5d1` — CLI: fresh per-run session (no cross-run log pollution).
- `74fc259` — CLI: live step streaming + `files_list` + saner step cap.
- `bfbddca` — honest 401 handling (no futile refresh; surface the real reason).
- `bd8d388` — full-power model-call backstop (100, env-overridable; tool calls uncapped) + client-faithful headers (User-Agent/version/originator/stable session+thread ids) + DYNAMIC version (probes `codex --version`) + consent-gated CLI install.
- `3063ab6` — **auto-login**: when unconfigured or token revoked, the CLI runs the sign-in flow for the user (browser OAuth) and retries.
- `1b0bf04` — `files_read_many` (batch reads: a 66-model-call overview → ~4).
- `e246e9d` — **live answer streaming** (token-by-token to the terminal).

**Then (the brain + hands session — current):**
- `7c15f6e` — **the brain**: durable memory on by default (`src/memory/`) + the persona triad (`src/persona/`); pure core untouched.
- `b9ef6a9` — **deepened the brain**: `forget` tool, deterministic automatic capture, `bun run cli --memories` view.
- `d92ae76` — **the first hands**: `files_write`/`files_restore` (caution, backup-before-overwrite undo) + a real CLI preview→confirm consent gate.
- (plus `0a94b8a`, `82f97d7`, and this update — docs/handoff refreshes.)

## 5. Verified facts & caveats (apply the fact-reliability rule)

- The ChatGPT-subscription **protocol is verified** (openai/codex 0.131.0 source + live runs) and saved to Engram `reference/codex-chatgpt-protocol`. It is **VOLATILE** — re-verify endpoint/headers/`client_id`/refresh on CLI upgrades.
- **REVOCATION RISK (important):** heavy automated usage got the token revoked twice (`token_revoked`). Client-faithful headers + gentler usage REDUCE but do **not** ELIMINATE this on an undocumented endpoint. The guaranteed-safe heavy-use path is a **raw API key** (`OPENAI_API_KEY` → the openai-compatible adapter, documented + metered, no revocation). Architecture is provider-neutral precisely so this isn't fatal. See Engram `model-access/subscription-revocation-risk`.
- Model access (subscription-first; OpenAI + Anthropic only for now) verified 2026-06-02; see `project-model-access-constraint.md`.

## 6. THE V1 BUILD ORDER — the actual roadmap (v1 spec §5)

- ✅ **Step 1 — Walking skeleton (DONE):** spine + immune system + one reversible verb (find & summarize), end-to-end, plus the real-model path.
- 🟡 **Step 2 — PORT THE BRAIN (memory + persona DONE; fallback chain remains):**
  - ✅ **durable memory on by default** — `src/memory/`: a thin `bun:sqlite`+FTS5 store (remember/search/profile/forget), a **pure** `buildMemoryContext(profile, recalled)`, and model-driven `remember`/`recall` tools. On by default; `AGENT_MEMORY=off` opts out.
  - ✅ **the personality triad** — `src/persona/`: `Persona { identity, soul, voice }` value type + **pure** `renderPersona` + warm for-everyone defaults + a `persona.json` loader (safe fallback). Composed per-turn in `src/runtime/brain.ts` and fed the existing `systemPrompt` seam — **the pure core never changed.**
  - Built with TDD; **proven end-to-end** (fact saved in conversation A, recalled in a separate conversation B). Spec: `docs/superpowers/specs/2026-06-02-brain-memory-persona-design.md`.
  - Recon corrected the myth: the real wotann pipeline is **3 layers** (blocks → folded files → recall), not 4; coupling was minimal (~70/80 leaf), so the 4,665-line `store.ts` was **re-derived thin (~110 lines)**, not ported. Vectors/KG/rerank are deferred behind `MemoryStore.search()`.
  - ✅ **deepened (this session):** a `forget` tool (memory self-management), deterministic **automatic capture** (an explicit "remember …", or a clear name/location, is never lost even if the model doesn't call the tool — high-precision, never invents), and a `bun run cli --memories` transparency view (`MemoryStore.all()`).
  - ▶️ **Remaining for Step 2:** the provider **fallback chain** (preferred→paid→free/local, never a dead end). Mind the standing guardrail — do **not** over-polish provider plumbing; scope it tight (a composite provider that tries the next on `ProviderAuthError`).
- 🟡 **Step 3 — PORT THE HANDS (file actions + browser-read DONE; click/type + deep CU remain):**
  - ✅ **file actions:** `files_write`/`files_restore` (`caution`, path-confined, single-level backup-before-overwrite undo under `.agent/.trash`) — first to exercise the risk-gated approval path. CLI consent gate **previews + confirms** (was always-deny). `src/tools/builtins/files-write.ts`.
  - ✅ **browser computer-use, read slice (this session):** the **"Watchable Sandbox Profile"** — the agent opens its *own* dedicated Chrome (separate profile w/ authorized logins, **never** the user's real browser), driven over **raw CDP via Bun's WebSocket (zero dep)**; perception = the **accessibility tree** (not screenshots); a **default-deny domain allowlist enforced in deterministic code before navigation** (a prompt-injected model can't reach an off-list site; `file:`/`data:` refused). `browse_read` (`safe`). Proven end-to-end. `src/browser/`; spec + the full research synthesis (ceiling, security evidence, Bun gotchas) in `docs/superpowers/specs/2026-06-03-browser-computer-use-design.md`.
  - ✅ **browser actions (this session):** `browse_click` + `browse_type` (`caution`, behind the same consent gate) — target elements by accessibility **role + name** from the snapshot (`findTarget`); real clicks via `Input.dispatchMouseEvent` at the box center, real typing via `DOM.focus`+`Input.insertText`; a real `wait_for(load)` via `CdpClient.waitForEvent` (registered BEFORE the action so the event is never missed; replaced the 1.2s settle). **Stayed raw-CDP (zero dep)** rather than adopting `playwright-core` — the working read path + Bun's flaky `connectOverCDP` made that the lower-risk call; `playwright-core` remains the documented upgrade for locator/frame robustness. Proven e2e (type→click→the page reacted). `src/browser/{session,perception,cdp,tools}.ts`.
  - ✅ **request-level allowlist on click-navigation (this session):** the dedicated Chrome intercepts every top-level navigation via **CDP Fetch** and blocks off-allowlist hosts BEFORE they load (a clicked link can't escape the allowlist); `browse_click` detects the block (chrome-error) and reports it. Plus **intelligent model retry** (`src/runtime/retry.ts`: transient 5xx/429/network retried with exponential backoff 1–3×; auth/4xx never retried).
  - ▶️ **Remaining for Step 3:** full-egress default-deny (gate subresource fetch/XHR too, not just navigations — break-risk, do carefully) + multi-tab/frames/robust locators (the `playwright-core` upgrade, if/when needed) + the deep-desktop 4-layer engine (API→A11y→Vision→Text) + the watchable-sandbox/Activity-log/kill-switch *surface*. **Ceiling honesty:** ~70-75% reads, ~45-50% authenticated writes; **buy** captcha/anti-bot, human-in-loop for auth, prompt injection is a permanent constraint (dedicated profile + allowlist + Plan-then-Execute contain it). Ride OS substrate; don't build a cross-platform sandbox as the moat.
- **Step 4 — CROSS-PLATFORM:** Windows daemon target + **iOS thin client** (PWA → Capacitor) + the **relay** (Cloudflare Tunnel default + Tailscale WireGuard fallback; the daemon already enforces loopback-bind + 32-byte token + Host/Origin allowlist) + the **watchable sandbox** per OS (the agent works in its own visible-cursor space while you keep your screen).
- **Step 5 — BREADTH:** voice (push-to-talk + duplex) + skills (consume MCP + SKILL.md, progressive disclosure) + the **proactive iOS Home** (HeroAsk, WhereYouLeftOff, ProactiveCardDeck, MorningBriefing, FloatingAsk, Widgets/Watch/CarPlay).
- **Later (NOT v1):** the coding agent as an ecosystem app; a marketplace (consume, don't produce, in v1).

Posture: **complete-at-launch, incremental-in-construction** — each step fully wired + proven (immune system enforcing) before the next.

## 7. Open decisions (Gabriel; non-blocking for Step 2)

Lead persona (tech-comfortable-bridge vs straight-to-non-technical) · brand (keep Norse/WOTANN or a warmer mass-market name; keep the two-name discipline) · memory privacy (local-plaintext auditable vs encrypted cloud sync). **De-risking still owed:** real-user validation (#1 risk — will a non-technical person let an agent act on their machine?), a sharper wedge, concrete v1 security/egress policy, business-model unit economics.

## 8. Near-term backlog (nice-to-have; NOT the roadmap — do not let it crowd out §6)

- **Model + reasoning-effort switching by the user** (Gabriel asked, "later down the line"): let the user change the model and the reasoning effort via natural language ("use gpt-5.4", "think harder/faster") OR a slash-style command/flag. Tech notes: model is already env-configurable (`AGENT_MODEL`); reasoning is the Responses `reasoning:{effort}` param the subscription adapter currently OMITS — add it; NL control = a small tool/command that mutates session config. A `--fast` flag (low reasoning) shrinks the brief pre-answer pause.
- Stream the **openai-compatible** (API-key) adapter too (only the subscription streams today).
- A per-request **fetch timeout** (the one remaining "could hang" mode — a stalled network call; not yet guarded).
- **Decide on the "codex" surface:** Gabriel wants no Claude/Codex *attribution* in git (DONE — history is clean, sole author = him). Separately, he may want the codex CLI *dependency* abstracted behind a neutral name (rename `codex-*` files + reword earlier commit messages) so a public repo doesn't reveal the mechanism — confirm before doing (it rewrites history).

## 9. Standing guardrails (Gabriel's confirmed preferences)

- **No Claude or Codex authorship attribution in git/GitHub — ever.** History is currently 100% authored+committed by Gabriel with zero AI trailers; keep it that way (settings already enforce empty commit/PR attribution).
- **Don't lose sight of the product:** personal agent for everyone. Provider plumbing is means, not end.
- Immutable data · many small files (≤800 lines, CI-enforced) · TDD (RED→GREEN→REFACTOR) · research-before-coding.
- **Fact-reliability:** trust the decisions, verify the cited facts (esp. anything about the undocumented endpoint).
- When a safety/config **hook false-positives** on a legitimate action, remove the specific obstruction and continue — don't keep asking (see `feedback-remove-obstructing-hooks.md`). Keep genuinely protective hooks (e.g. `dangerous-command-guard`).
- Full autonomy: the user says WHAT, you decide HOW; commit at logical milestones (no attribution).

## 10. Verify / run

```sh
bun run verify     # gen + strict typecheck + immune system + 222 tests (the full gate)
bun run cli "..."  # subscription-first; auto-signs-you-in; streams live; remembers you; writes files + reads the web (with confirmation/allowlist)
bun run cli "Read en.wikipedia.org/wiki/Bun_(software) and summarize it"   # browser-read (opens its own Chrome window; wikipedia is allowlisted by default)
bun run cli --memories   # show exactly what the agent remembers about you, then exit
AGENT_MEMORY=off bun run cli "..."             # disable durable memory for a run (persona stays)
AGENT_BROWSER_ALLOWLIST="news.ycombinator.com" bun run cli "..."   # add sites the browser may visit (default-deny)
AGENT_BROWSER=off bun run cli "..."            # disable the browser; AGENT_BROWSER_HEADLESS=1 hides the window
AGENT_MODEL=gpt-5.4 AGENT_MAX_MODEL_CALLS=300 bun run cli "..."   # knobs
OPENAI_API_KEY=sk-... bun run cli "..."   # API-key path (no revocation risk, heavy use)
bun run cli --demo "..."   # keyless scripted demo
bun run daemon     # secure loopback RPC daemon
```

Note: `expect(...).rejects.toThrow()` lines show a benign LSP hint ("await has no effect") — it is a tsserver false-positive, NOT a `tsc` error; `bun run typecheck` is clean. Do not remove those awaits.
