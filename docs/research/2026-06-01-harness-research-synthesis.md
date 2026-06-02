# Agent Harness — Research Synthesis & Direction

> Date: 2026-06-01 · Source: 7-agent parallel research (986K tokens) + wotann post-mortem.
> Status: research complete; strategic direction pending Gabriel's decision on the central fork (§6).
> **AUDIT NOTE 2026-06-02:** Coding-harness-era research. Do not use as consumer personal-agent v1 strategy. Surviving pieces: minimal spine shape, provider-neutral loop, JSONL sessions, RPC, and anti-god-file immune system. Current routing is in `/Users/gabrielvuksani/Projects/agentic-agent/HANDOFF.md`.

## 0. The locked decisions (from Gabriel)

| Decision | Choice |
|---|---|
| Topology | Local daemon + thin clients + secure relay |
| Starting point | Greenfield core; mine wotann + the 333KB corpus for *ideas*, not code |
| Model access | Subscription OAuth (Claude Pro/Max, ChatGPT/Codex) — no API keys |
| v1 north star | Power-user daily driver, in a casual UI, OSS-friendly, benchmark-capable (all four — served by ONE core, sequenced one surface at a time) |
| Model thesis | **Frontier-first.** NOT "make local models as good as Claude." Model-agnostic by *architecture* (free, no lock-in), frontier-first in *practice*. |

## 1. Why the prior attempt died (so we never repeat it)

`wotann` was the **third** attempt (spec → built as `nexus/` 108 files/922 tests → deleted → rebuilt as `wotann` *more* ambitiously: 1,398 files, 25 providers, 25+ channels, 6 surfaces incl. Watch+CarPlay). Failure was **structural and disciplinary, not vision**:

- **God-files via a hand-grown router.** `index.ts` = 14,312 lines / 350 command branches; `kairos-rpc.ts` = 12,353; `runtime.ts` = 8,631. Seeded week 1, grew unfixable. Rot was concentrated: 3.7% of files = 22.2% of LOC.
- **Build-then-wire / zombie code.** 227 "wire/wired" commits, 79 "dead/zombie/stub" commits vs. **41 refactors**. There was literally a `src/cli/orphan-wires/` directory with 36 orphaned command files.
- **Scope explosion.** 5 surfaces, 25 channels, 223 features. 799 feat-commits : 41 refactors (19:1). Cross-surface parity rule = an N× tax on every feature.
- **Thrashing.** 1,483 commits in 6 weeks, peak 281/day, ~21% "fix" commits, a mid-flight architecture reversal (D25 reversed D20). Abandoned after a "command-center pivot."

Tellingly, wotann's **own final pivot** (2026-05-31 "Codex handoff") independently concluded: *verification-first, subscription-auth, **NO local models**, "build by subtracting ~250K LOC."* Gabriel's instinct and that pivot agree.

## 2. The convergent backbone (validated, and small)

Every serious 2026 system converged on the same shape:

- **One local daemon** exposing **line-delimited JSON-RPC 2.0** (Codex app-server's `Thread > Turn > Item`; Zed's **Agent Client Protocol / ACP** is the cross-vendor standard — "LSP for agents," co-developed with JetBrains + Google, with a distribution registry).
- **Every surface is a thin render+relay client** (CLI/TUI/web/mobile/IDE). The TUI in Codex/Zed is *already* a thin client over the core.
- **Minimal core = four things only:** (1) the agent while-loop, (2) a tool registry, (3) append-only JSONL session persistence (resume/fork), (4) the one RPC surface. Everything else (memory, planning, skills, multi-agent) is a pluggable adapter or MCP server — **never in the core.**
- **Empirical floor:** ~1.6% AI logic vs 98.4% infrastructure; ~20K lines is sufficient (vs wotann's 437K).

## 3. Model-agnosticism is one architectural rule

**Separate reasoning from enforcement: the model only emits `tool_use`; the daemon validates and executes.** The provider becomes a swappable adapter behind the loop — agnosticism then costs ~nothing. Core seams (from the OpenAI Agents SDK, the cleanest reference):

- `Model` ABC (2 methods: `get_response`, `stream_response`) + `ModelProvider` ABC (1 method).
- `Tool` = `{name, description, json_schema, async handler}`; schema auto-derived from a typed function.
- `Session` protocol (4 methods) for persistence.
- **`NextStep` ADT** = `{FinalOutput | Handoff | RunAgain | Interruption}` — *this* is the loop's control flow; it keeps the loop tiny and exhaustively handled.
- Default wire format = **universal Chat-Completions** (every model speaks it), NOT Responses-API-locked (Codex's mistake). Per-provider quirks live in a declarative `ProviderProfile` dataclass, never as `if (isAzure)` branches in the loop.

**Cautionary tales:** Devin (no BYO-key, zero agnosticism) and Windsurf (narrowing to proprietary models post-acquisition) — owning the model fights agnosticism.

## 4. Cross-device is already solved

Two orthogonal pieces (both of which wotann correctly identified):

1. **Stateless thin clients + server-side session state** → any client attaches to any thread by id = **"teleport"** (start on phone, finish on CLI). State lives on the daemon's disk (JSONL transcripts + session roster).
2. **Secure relay = Tailscale mesh** (WireGuard, zero public ports, Tailscale Serve = TLS). **Never expose the daemon port publicly** — Archon (CVE-2025-65719/69443) and OpenClaw were exploited via DNS-rebinding/CORS turning localhost into LAN RCE. Bind loopback; reach only over the mesh. Don't build your own relay.

## 5. The differentiation candidates (the wedge)

The engine is commoditized. The *moat* must be above it:

- **Verify-by-reproduction (strongest candidate).** wotann's cleanest module — `verification/reproduction/` (12 files, avg 67 lines, built *last*, fully TDD'd with real git-worktree + subprocess proofs, hash-chained, **never trusts the agent's self-report**). *No shipping competitor verifies in a separate trust boundary.* Pairs with taint-aware approvals + multi-model judging = an "uncontested triple."
- **Seamless cross-device UX** (teleport + a casual-beautiful, pro-powerful UI) — where every existing tool is weak.
- **Orchestration over multiple agents** (Warp / Mission-Control shape).
- **Shared-context-as-infrastructure** (Archon's idea: durable project memory the agent reads/writes) — but *not* as the moat (Archon's authors abandoned "be the MCP backbone").

## 6. THE central fork (needs Gabriel's call)

**Do we build the agent engine, or orchestrate the frontier engines that already exist?**

- **Direction A — Build the engine.** ACP-native local daemon + minimal loop + provider adapters + thin clients. You own the substrate; most control + benchmark-tuning + most defensible long-term; but you rebuild the convergent/commoditized part, and it's the most work.
- **Direction B — Orchestrate existing CLIs.** A thin control plane (daemon + web + mobile + trust layer) that drives Claude Code / Codex / Gemini CLI as subprocesses via their existing ACP/RPC/exec interfaces. Fastest to a powerful product; instantly multi-model; **inherits their subscription auth + frontier quality**; dodges the god-file trap entirely. But you're a layer (less defensible) and exposed to upstream CLI changes.
- **Direction C — Hybrid (recommended).** Ship Direction B *now* (orchestrate + cross-device + trust + UX = the differentiated layer), behind a clean internal `Engine` interface so you can drop in your *own* engine (Direction A) later without changing the surfaces. **Start as the orchestrator; earn the engine.** Serves all four of Gabriel's goals fastest while keeping the substrate door open.

## 7. The structural immune system (anti-god-file, by construction)

Each is a *mechanical* guard, because wotann proved prose rules don't hold under growth pressure:

1. **Generated dispatcher** — the CLI/RPC router is generated from a declarative command/tool schema (one file per command, auto-registered). Never hand-grow a router.
2. **800-line CI gate** — build *fails* if any file exceeds the cap. (wotann stated the rule; 52 files broke it because nothing enforced it.)
3. **"Wired-or-deleted" hook** — CI greps each new exported symbol for an import site outside its own test; zero hits = reject. Build caller + callee in the same change.
4. **One primary surface** — every new surface consumes the *same* daemon-RPC contract as a generated thin client; no bespoke per-surface integration.
5. **Provider-name CI grep** — fails on any literal `anthropic`/`openai`/`claude` outside the provider-defaults file.
6. **Decision-lock list** — architectural decisions get spec→plan→TDD and a "LOCKED, do not re-litigate" registry; reversing requires a new spec, not an in-flight commit.
7. **Generated stats** — never hand-maintain LOC/file counts in docs (wotann's drifted 345k→453k).

## 8. v1 scope (ruthless)

**IN:** `agent serve` daemon · minimal core loop · tool registry · JSONL sessions (resume/fork) · JSON-RPC (ACP-compatible) · ONE thin TUI client · 2 model paths via subscription OAuth (Claude + one OpenAI-compatible) · progressive-disclosure memory (folded-context, ported from wotann) · plan-before-code gate · **verify-by-reproduction** (ported) · the §7 immune system · loopback bind + Tailscale relay path.

**CUT (earned later, behind the RPC contract):** desktop app · iOS/Android/Watch/CarPlay · browser extension · 25 messaging channels · computer-use · 37-layer middleware (start with ~4) · 131 skills (ship ~10) · capability-augmentation / local-model emulation (de-prioritized per frontier-first thesis) · marketplace · voice · Live Canvas · daemon cron/proactive · cloud/ambient tier.

**Ship order:** binary `agent serve` (loopback + QR pair + OAuth) → thin TUI → static web SPA → QR-paired mobile PWA → ACP for free IDE distribution → optional cloud tier.

## 9. Liftable-verbatim modules from wotann (clean leaf code, <360 lines each)

1. `verification/reproduction/` — verify-by-reproduction loop (the wedge).
2. `folded-context.ts` (signature-only file injection, ~50× token savings) + `context-builder.ts` (single composition site) + `block-memory.ts`.
3. `fallback-chain.ts` (provider redundancy for the *same* frontier model; never degrades) — reframed for frontier-first.
4. Personality triad (one identity/soul file) — but each rule backed by a hook, not prose.
5. WASM/deterministic bypass for cheap ops (JSON/base64/hash/sort) — 352× faster, $0.

## 10. Open questions for Gabriel

1. **The §6 fork** — A (build engine), B (orchestrate), or C (hybrid: orchestrate now, engine-interface for later)?
2. **Greenfield-pure vs. port-clean-leaf-modules** — greenfield composition root is settled; OK to *port* the 5 clean modules in §9 rather than rewrite them?
3. **Stack** — TypeScript/Bun (one language across daemon+web+mobile, single-binary via `bun build --compile`, Claude Agent SDK is TS-first) vs Rust (Codex/Zed; fastest binary, slower to build)? Leaning Bun/TS.
4. **Wedge** — lead with verify-by-reproduction as the headline, or lead with seamless cross-device UX and treat trust as a feature?
