# Agent Harness — v1 Architecture & Build Plan

> Date: 2026-06-01 · Status: DESIGN — awaiting Gabriel's review before implementation.
> Companions: `docs/research/2026-06-01-harness-research-synthesis.md` (architecture research), `2026-06-01-product-strategy.md` (positioning/UX). Decisions in `~/.claude/.../memory/project-*.md`.
> **AUDIT NOTE 2026-06-02:** Superseded coding-harness-era spec. Do not implement consumer personal-agent v1 from this file. Use `docs/superpowers/specs/2026-06-02-personal-agent-v1-design.md` and `HANDOFF.md`.

## 0. Locked decisions (the contract)

| | |
|---|---|
| Shape | Headless **engine** + thin clients + **Cloudflare-Tunnel** relay (Tailscale private-paired = privacy-max fallback); stateless clients + server-side state ("teleport") |
| Engine | **Build our own, minimal** (~20K-line target). Core = loop + tool registry + JSONL sessions + ACP-compatible RPC. Everything else = adapter/plugin/MCP. |
| Stack | **Bun + TypeScript.** Single-binary `bun build --compile`. `bun:sqlite`. Thin supervisor + recycled per-session processes. |
| Model access | **Per-provider hybrid auth.** Own-loop: OpenAI/Codex-OAuth + API-key + local. Delegate to real `claude` CLI for Claude-subscription (ToS-compliant). |
| Wedge | `OWN-ENGINE · MODEL-AGNOSTIC-FRONTIER-FIRST · VERIFY-BY-REPRODUCTION · CROSS-DEVICE`. Verify-by-reproduction = trust headline AND #1 benchmark lever. |
| OSS | **Fully open source.** Monetize via hosted relay/cloud + team/enterprise. |
| v1 surface | **Headless engine + thin WEB client** (board + artifacts + relay); CLI as near-free pro client. |
| Discipline | The anti-god-file **immune system** wired from commit #1. |

## 1. Module map (many small files; ≤400 LOC typical, 800 hard cap, CI-enforced)

```
engine/                         ← the headless core (a single Bun process; the "daemon")
  core/      loop.ts · next-step.ts (FinalOutput|Handoff|RunAgain|Interruption) · session.ts · types.ts (immutable)
  providers/ provider.ts (the seam) · profile.ts (declarative quirks) · router.ts (Auto) · fallback.ts · registry.ts
             adapters/ openai-compat.ts · anthropic-apikey.ts · codex-oauth.ts · claude-cli.ts (DELEGATE) · ollama.ts
  tools/     tool.ts (Zod def) · registry.ts (fs self-register + lazy activate) · permission.ts (canUseTool + risk-classify)
             builtins/ read · write · edit (hash-anchored) · bash (marker-poll) · glob · grep · search   (one file each)
  loop-control/ doom-loop.ts · retry-annotation.ts · diminishing-returns.ts · pre-completion.ts · ttsr.ts · env-bootstrap.ts
  verify/    reproduce.ts (clean-sandbox re-run) · proof-bundle.ts · critic.ts (R4P pre-screen) · gate.ts (after-agent, non-bypassable)
  sandbox/   os-sandbox.ts (Seatbelt/Landlock, fail-closed) · shell-ast.ts (tree-sitter-bash) · ladder.ts (Ask→Plan→Auto→Yolo)
  memory/    folded-context.ts · context-builder.ts (single composition site) · block-memory.ts · compaction.ts (deterministic 5-stage)
  sessions/  jsonl-store.ts (append-only, resume/fork) · plan-recovery.ts (task_plan/findings/progress + detectLostContext)
  rpc/       protocol.ts (ACP Thread>Turn>Item) · dispatch.generated.ts (GENERATED) · methods/<one file per method> · server.ts
  serve/     headless.ts (HTTP+WS) · ring-buffer.ts (replay {last_seq}) · auth.ts (32-byte token, constant-time)
clients/
  web/       the v1 casual face: board · artifact/proof review · two dials · approval cards
  cli/       thin TUI (pro client) — a thin RPC client, NOT the engine
tooling/     the immune system: check-file-size · check-wired · check-provider-names · gen-dispatch   (run in CI + pre-commit)
```

**The four pluggable seams (the entire extensibility surface):** `Provider` (get_response/stream_response) · `Tool` ({name, zodSchema, handler}) · `Session` (get/add/pop/clear) · the RPC `protocol`. Nothing else may grow public surface.

## 2. The wedge: verify-by-reproduction (`verify/`)

Every task that produces code changes ends — by default, non-bypassably — with:
1. **Critic pre-screen** (`critic.ts`, R4P-style, execution-free): cheap LLM/static check; ~72% acc, 50× faster than re-running. Filters obviously-incomplete work before paying for reproduction.
2. **Reproduction** (`reproduce.ts`): re-run the change in a **clean, isolated worktree/sandbox** (fresh `git worktree`, `bun:spawn` under the OS sandbox), execute the relevant tests/build.
3. **Proof bundle** (`proof-bundle.ts`): the task's terminal artifact = `{failing→passing test, diff, run logs, cost, optional screenshot/recording}` — content-hashed, append-only.
4. **Gate** (`gate.ts`): `after_agent` hook that refuses to mark "done" unless reproduction passed (or is honestly labeled **`unverified`** where reproduction can't reach — docs/UI/non-testable). The agent's self-report is **never** ground truth.

This single subsystem is the trust headline AND the benchmark-accuracy mechanism (execution-based selection). It is ported/rebuilt from wotann's cleanest module (`verification/reproduction/`, 12 files, avg 67 LOC, the inverse of every wotann failure mode).

## 3. Per-provider hybrid auth (`providers/`)

`Provider` interface with three **postures** behind one seam, so the loop never knows the difference:
- **direct** (own-loop): `openai-compat`, `anthropic-apikey`, `codex-oauth`, `ollama` — typed `fetch` + streaming; quirks in `ProviderProfile` data, never `if (isAzure)` branches.
- **delegated**: `claude-cli` — shells out to the real `claude` CLI (ToS-compliant subscription path); our loop orchestrates it as an inference transport.
- **router/fallback**: `Auto` default (capability-category routing), frontier-redundancy fallback (never silently degrades the model).

CI guard: **no literal provider name** (`anthropic`/`openai`/`claude`) outside `providers/`.

## 4. The immune system (`tooling/`, from commit #1)

1. **Generated dispatcher** — `rpc/dispatch.generated.ts` is generated from `rpc/methods/*` (one file per method); never hand-grown.
2. **800-line CI gate** — build fails on any file over the cap.
3. **Wired-or-deleted** — CI greps each exported symbol for an import site outside its own test; zero ⇒ reject.
4. **One-surface rule** — every client consumes the same RPC; no bespoke per-surface logic in the engine.
5. **Provider-name grep** — §3.
6. **Decision-lock list** — `docs/decisions/LOCKED.md`; reversing requires a new spec.
7. **Generated stats** — never hand-maintain counts.

## 5. Phased build plan (each phase is shippable and proves a piece of the wedge)

- **Phase 0 — Spine + immune system.** `core/` (loop, NextStep, session, types) + `tools/` (tool, registry, 4 builtins, permission stub) + `sessions/jsonl-store` + `rpc/` (protocol, generated dispatch, server, core methods) + **one** provider adapter (`openai-compat` *or* `claude-cli`) + all of `tooling/`. **Proves:** a real agent task runs end-to-end over RPC with the discipline guards live. TDD throughout.
- **Phase 1 — Reliability + verify-by-reproduction (the moat, built early).** `loop-control/*` + `verify/*` + `sandbox/*` + `memory/folded-context`+`compaction`. **Proves:** every coding task ends with a reproduced, gated proof bundle; a real OS-grounded permission ladder (no allowlist theater).
- **Phase 2 — Web client (board + artifacts + cross-device).** `serve/*` (headless HTTP+WS + replay) + `clients/web` (board, artifact/proof review, two dials, approval cards) + `clients/cli` (thin TUI). **Proves:** the casual loop (folder→sentence→plan→proof→ship) + phone-as-window relay, one codebase reaching desktop/web/phone.
- **Phase 3 — Hybrid-auth breadth + router/Arena + capture.** the remaining `providers/adapters` + `router`/`fallback` + Arena (cross-model best-of-N, verified winner) + one channel (Telegram/Slack) for capture. **Proves:** model-agnostic frontier-first + the neutral conductor.

Each phase = its own `writing-plans` plan → TDD → verify → commit. Phase 0 first.

## 6. v1 scope

**IN (the four-thing wedge, end-to-end):** the engine spine, verify-by-reproduction, real permission/sandbox, the loop-control reliability kit, hybrid-auth, the web board + artifact review + relay, **the day-1 iOS thin client (PWA day-0 + Capacitor wrap of the *same* web SPA)**, the CLI thin client, the immune system.

**OUT / deferred (post-wedge):** native *desktop* app, A2UI/Live-Canvas, computer-use, the 24-channel gateway (one capture channel only in P3), voice, fine-tuning/RL, knowledge-graph RAG, the marketplace, 100+ skills (ship ~10 core), arena beyond best-of-N. (iOS is now IN — as a thin PWA/Capacitor client, not a native rewrite.)

## 7. Recommended resolutions for the remaining open items

- **Verification depth (v1):** ship **proof bundle = test + diff + logs + cost + screenshot**; the full self-driving browser *recording* is Phase 2+ (heaviest, most novel — bake it after the core gate is solid).
- **Business model:** flat **Engine** subscription (hosted relay/cloud + team/enterprise), decoupled from token spend; code fully open.
- **Concurrency default:** worktree isolation, recommended 3–5 parallel runs surfaced in the board; container isolation opt-in for untrusted code.

## 8. Next step

On your approval of this design (and the §9 relay sign-off): `writing-plans` for **Phase 0**, then TDD build (RED→GREEN→REFACTOR), the immune system wired in commit #1.

## 9. Zero-cost stack, day-1 iOS, and the relay (2026-06-01 update)

**Verified: the whole stack is $0 to build, run, and distribute — with exactly ONE optional hard cost.**

**$0 bill of materials:** Bun + TS + `bun:sqlite` (single binary via `bun build --compile`) · GitHub Actions on a **public** repo (free + unlimited; never use hosted macOS runners — build iOS locally) · GitHub Releases + Homebrew tap + npm for distribution · Cloudflare Pages for the landing + web client (unlimited bandwidth, commercial-safe; GitHub Pages for OSS *docs* only) · models: the user's own subscription (`codex-oauth` + `claude-cli` delegate) OR the **key-free casual path Cerebras (1M tok/day) → Groq / Gemini-Flash-Lite → Ollama**, router rotating on HTTP 429 (never route proprietary code through Gemini free — it trains Google's models).

**The ONE unavoidable cost: Apple Developer $99/yr** — and only for the App Store listing / TestFlight / reliable remote push / installs lasting >7 days. The day-0 PWA path needs none of it. A domain (~$10/yr) is fully avoidable (`*.pages.dev`, `*.trycloudflare.com`, free subdomains).

**Day-1 iOS — two layers, ONE codebase (honors the one-surface rule):**
- **Layer 1 — PWA (day 0, $0, no Apple account):** the web SPA + manifest + service worker over HTTPS through the relay. iOS 26 opens home-screen sites as real web apps; the live WebSocket window works immediately. The no-background-socket limit is a non-issue — `serve/ring-buffer.ts` `{last_seq}` replay re-streams on foreground reconnect (so **WS-connect-on-foreground is the source of truth**, with APNs to wake the app for approvals).
- **Layer 2 — Capacitor 8 (the $99 App Store build):** wraps the *same* SPA → native tab bar + Face ID unlock + APNs push (free FCM→APNs). Clears App Store Guideline **4.2.7 "Remote Desktop Client"** natively because **code stays on the host** — frame it as a control surface for the user's own daemon, never "our website on your phone." Paying $99 later is a config flip, not a rewrite.
- Rejected for day-1 (addable later, no rewrite): React Native/Expo, Tauri Mobile (foundation-only), native SwiftUI.

**⚠️ One LOCKED decision reverses — needs your sign-off (decision-lock rule §4.6):**
> **Relay: Tailscale → Cloudflare Tunnel.** Tailscale **Funnel** (its only $0 public-link path) was **paywalled in April 2026** ($8–18/seat); Tailscale's free path is now paired-device-on-the-tailnet only. **Cloudflare Tunnel** is $0, outbound-only, native WebSockets, no public IP, free DDoS/WAF, reachable from any browser with no phone-side install. **Tailscale (private-paired, WireGuard E2EE) stays as the privacy-max fallback toggle.**

**Security invariant added (Cloudflare terminates TLS at its edge):** the "code never leaves the host" guarantee is enforced by **never sending code bodies through the relay** — only screenshots, terminal, diffs, and approvals stream. (The Tailscale-paired fallback is end-to-end encrypted — the privacy-max option and a real differentiator vs relays that see user code.) `serve/auth.ts` rules stand: bind `127.0.0.1`, 32-byte constant-time token even on loopback, strict Host+Origin allowlist (validated on stream endpoints too, since SSE/streams bypass CORS preflight).

**Phase 2 gains:** PWA manifest + service worker, the Capacitor shell, native tab bar, Face ID unlock, APNs-wake — all over the *same* `serve/headless.ts` HTTP+WS. No second codebase, no bespoke per-surface engine logic.

**New risks to design against:** Cloudflare free daily caps (100k req/day — fine for a screenshots/approvals window, never for routing code); relay uptime tied to the host's home internet (acceptable for a personal daemon window); free-model limits shrinking fast (router must depend on no single provider); App Store 4.2 thin-wrapper risk (bake native tab bar + push + Face ID + the 4.2.7 framing in *before* first submission).
