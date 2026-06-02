# HANDOFF - Personal AI Agent Project

**Date:** 2026-06-02  
**Status:** Research/design recovery complete; no implementation started.  
**Workspace:** `/Users/gabrielvuksani/Projects/agentic-agent` is currently **not a Git repository**. It contains docs only.

## Start Prompt

```text
Read HANDOFF.md, then continue.

We are building a personal AI agent that lives on the user's computer and does things for them: a better Hermes Agent + OpenClaw, for everyone from technical users to non-technical family members. It is cross-platform and model-agnostic by architecture. It is NOT a coding tool in v1; a coding agent is a later ecosystem app.

This handoff has been audited. Treat specific claims as verified only where marked. Do not revive stale coding-harness strategy or stale OAuth/security claims. Before coding, use the current next-step section.
```

## Current Understanding

The product is a personal computer-use agent:

- The desktop daemon runs on the user's computer and remains the source of truth.
- Phone/iOS is a thin control surface, not where the agent runs.
- Model choice is an adapter concern; core code must not name providers.
- Trust is not "the model said it worked." Trust is preview, confirmation, undo, activity logs, provenance, and honest failure states.
- Security is structural containment and deterministic policy, not prompt wording.
- Memory is durable and on by default.
- The product should eventually become platform/ecosystem-ready, but v1 consumes existing ecosystems rather than running a marketplace.

## Audited Corrections

These are the issues fixed in this handoff and related memory/spec files:

| Previous Claim | Correction |
|---|---|
| "Research is done; do not re-run it." | Strategic research is extensive, but specific facts remain verification-gated. Do not redo broad research; do verify any cited number, date, policy, or platform claim before betting on it. |
| "The user brings their own key / local model." | Not the v1 default. Current model-access direction is user-paid ChatGPT/Claude plan sign-in where allowed, with raw keys/local/other providers later. Core remains provider-agnostic. |
| "Anthropic re-enabled subscription access" as current fact. | Date-sensitive. On 2026-06-02, Claude Agent SDK plan access is a future/scheduled June 15, 2026 change, not already landed. Re-verify at implementation time. |
| "No subscription OAuth as the spine." | Correct architectural lesson, wrong if read as "never support subscription sign-in." Provider auth must live behind adapters and never define core architecture. |
| "85% of wotann ports as-is" / "70% design right" as fact. | Treat as a port-manifest hypothesis. Verified facts support clean islands in wotann, but actual portability must be proven by spikes/tests. |
| "Cross-platform + full deep desktop + watchable sandbox day 1" as a validated build guarantee. | Gabriel wants this as product ambition. It is not proven feasible for 1-2 people. The walking skeleton is safe; the full sandbox/deep-desktop roadmap needs OS-substrate decisions and validation. |
| "Build now, stop cautioning" vs "validate first." | Correct split: build only substrate-independent skeleton now if requested; validate persona/wedge/security before betting the full multi-month build. |

## Verified Local Facts

The workspace has only docs:

- `HANDOFF.md`
- `docs/research/2026-06-01-harness-research-synthesis.md`
- `docs/research/2026-06-01-product-strategy.md`
- `docs/research/2026-06-02-audit-verdict.md`
- `docs/research/2026-06-02-corrected-strategy.md`
- `docs/superpowers/specs/2026-06-01-harness-v1-design.md`
- `docs/superpowers/specs/2026-06-02-personal-agent-v1-design.md`

`/Users/gabrielvuksani/Projects/agentic-agent` is not a Git repo as of this audit.

Verified wotann facts from `/Users/gabrielvuksani/Desktop/agent-harness/wotann`:

- `src` has 1,398 TS/TSX files and 453,489 LOC.
- 53 TS/TSX files exceed 800 lines.
- Biggest files:
  - `src/index.ts` - 14,312 lines
  - `src/daemon/kairos-rpc.ts` - 12,353 lines
  - `src/core/runtime.ts` - 8,631 lines
  - `src/memory/store.ts` - 4,665 lines
  - `src/desktop/companion-server.ts` - 3,781 lines
  - `src/lib.ts` - 3,723 lines
  - `src/daemon/kairos.ts` - 3,583 lines
- Rough subsystem counts checked:
  - `src/memory`: 97 files
  - `src/computer-use`: 23 files
  - `src/providers`: 76 files

These facts support "rot is concentrated and there are clean subsystem islands." They do **not** prove the old "85% ports as-is" estimate.

## Verified External/Volatile Facts

Use these as pointers, not as permanent truth:

- OpenAI has an official help article for using Codex with ChatGPT plans: <https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan>. This supports "Codex with ChatGPT plan exists"; third-party integration details still need implementation-time review.
- Anthropic has an official Claude Help article for using Claude Agent SDK with Claude plans: <https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan>. As of 2026-06-02, this describes a June 15, 2026 scheduled/effective change and separate plan credits; do not write it as already landed on June 2.
- Microsoft announced agent security/governance capabilities including MXC and Agent 365 on 2026-06-02: <https://www.microsoft.com/en-us/security/blog/2026/06/02/microsoft-build-2026-securing-code-agents-and-models-across-the-development-lifecycle/>. It describes early-preview OS-level containment/policy. Treat MXC as substrate to ride when mature, not something to outbuild.
- NVIDIA/Microsoft OpenShell/RTX claims were previously web-checked, but any star counts or timing should be re-verified before use in product or fundraising copy.

## Current Decisions

| Decision | Current State |
|---|---|
| Product | Personal computer-use agent for everyone; not a coding tool in v1. |
| Coding agent | Later app inside an ecosystem/platform, not the v1 wedge. |
| Stack | Bun + TypeScript remains the intended stack; Node fallback should stay possible. Do not cite "Anthropic owns Bun" unless re-verified. |
| Architecture | Greenfield spine; port only proven-clean wotann leaf modules after tests/spikes. |
| Core boundary | `core/` must be provider-neutral. Provider names belong only in provider adapters/config. |
| Clients | Desktop first; iOS is a thin control surface; Windows/macOS are daemon targets. |
| Ecosystem | Consume MCP/SKILL-style capabilities in v1 if useful; do not produce a public marketplace in v1. |
| Security | Ride OS substrate where possible; do not build a custom cross-platform sandbox as the moat. |
| Trust | Preview/confirm/undo, activity log, provenance, honest failure states. Verify-by-reproduction is for the later coding app, not consumer v1. |

## Current Open Risks

1. **User validation:** No proof yet that non-technical users will install, trust, and use a computer-controlling agent.
2. **Sharper wedge:** "Everything for everyone" is too broad. The likely first beachhead is the tech-comfortable bridge user, but this is not locked.
3. **Security architecture:** The principle is clear; the concrete v1 containment and egress policy are not.
4. **Business model:** "Zero setup" and "user-paid model access" can coexist, but unit economics and fallback behavior are not finished.
5. **wotann port reality:** Clean-looking modules still need runtime contract, wiring, and tests.
6. **Cross-platform scope:** macOS + Windows + iOS is product ambition; full day-one deep-desktop parity is not proven.

## Current Build-Safe Next Step

If Gabriel says to build, start only the substrate-independent walking skeleton:

- Initialize a clean Bun/TypeScript project.
- Add TDD setup.
- Add the immune-system checks from commit one:
  - 800-line gate
  - generated dispatcher
  - wired-or-deleted check
  - provider-name grep outside provider config/adapters
  - decision-lock file
- Implement the minimal spine:
  - `core/` loop types and `NextStep` ADT
  - `tools/` typed tool registry and permission/risk classification
  - `sessions/` append-only JSONL store
  - `rpc/` protocol plus generated dispatcher from `rpc/methods/*`
  - one provider adapter behind a provider-neutral interface
  - one read-only/reversible verb, preferably "find and summarize something on my computer or the web"

Do **not** start deep desktop control, watchable sandbox, public marketplace, cross-platform packaging, or wotann bulk-porting before the skeleton proves the spine and CI discipline.

## Recommended Non-Code De-Risking Steps

Run these before the full multi-month build:

1. **Concierge validation:** 5-8 screen-share tests with non-technical and bridge users. Test willingness to let an agent act on their real machine and accounts.
2. **Hardest-10 port spike:** Port the 10 most coupled wotann modules onto a bare spine with tests. Use real effort to recalibrate the port estimate.
3. **Security slice:** Define one OS-specific containment policy with default-deny egress and deterministic exception flow.
4. **Auth probe:** Re-check OpenAI and Anthropic terms/docs at implementation time; verify what is allowed and metered as of that date.

## Source Routing

Use current docs this way:

- `HANDOFF.md`: audited source of truth for continuation.
- `~/.claude/projects/-Users-gabrielvuksani-Projects-agentic-agent/memory/project-north-star.md`: compact current decision memory; should match this handoff.
- `~/.claude/projects/-Users-gabrielvuksani-Projects-agentic-agent/memory/project-model-access-constraint.md`: current auth/model-access caveats.
- `docs/superpowers/specs/2026-06-02-personal-agent-v1-design.md`: working spec, but only after the audited caveats added there.
- `docs/research/2026-06-02-corrected-strategy.md`: useful strategic framing, but facts remain verification-gated.
- `docs/research/2026-06-01-*` and `docs/superpowers/specs/2026-06-01-*`: coding-era background. Do not use as v1 strategy.
- `docs/research/2026-06-02-audit-verdict.md`: coding-market audit. Preserve for the later coding-agent app, not consumer v1.

## Do Not Repeat

- Do not claim all research is final.
- Do not claim Anthropic's June 15 plan-credit change has already landed on June 2.
- Do not call 85% wotann portability verified.
- Do not make "secure by construction" a slogan without OS containment and egress policy.
- Do not describe verify-by-reproduction as the consumer v1 trust mechanism.
- Do not treat "Mac + Windows + iOS day 1" as a reason to build three full platforms before the spine works.
- Do not put provider names in core.

## Immediate Status

No code has been written in this project. The next agent should either:

1. build the walking skeleton if Gabriel explicitly says build, or
2. run the validation/wedge/security de-risking steps if Gabriel wants to harden the plan first.
