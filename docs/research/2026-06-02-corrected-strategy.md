# Corrected Strategy - Personal AI Agent

> Date: 2026-06-02  
> Audit status: corrected after handoff audit. This document captures strategic framing, not immutable fact. Verify all numbers, dates, platform claims, and provider policies before relying on them.

## Product

Build a personal AI agent that lives on the user's computer and does things for them: better Hermes Agent + OpenClaw, usable from technical users to non-technical family members.

This is **not** a coding harness in v1. A coding agent is a later ecosystem app.

## Why This Is Still the Right Direction

The market signal is real: personal agents, computer-use agents, and OS-level agent substrate are all accelerating. Hermes/OpenClaw-style products prove demand among technical users. Microsoft, NVIDIA, OpenAI, Anthropic, Apple, and others are moving toward agents that act inside the user's computing environment.

The opportunity is not to outbuild the kernel owners on sandboxing. The opportunity is product:

- cross-platform experience
- model-agnostic architecture
- setup that normal people can survive
- durable memory
- trust UX that does not fake success
- ecosystem consumption without marketplace risk

## Differentiation

The intended product advantage is the fusion:

1. **Setup:** one app, minimal setup, no terminal as the default path.
2. **Security:** structural containment, deterministic policy, and default-deny egress where possible.
3. **Trust:** preview, confirmation, undo, provenance, activity log, and honest failure states.
4. **Memory:** durable, local-first unless/until sync is explicitly designed.
5. **Model choice:** provider-neutral core with adapter-based auth and routing.
6. **Cross-device control:** phone can ask; computer does the work.

## What Changed From the Coding-Harness Strategy

The coding-market research is not deleted, but it is refiled:

- verify-by-reproduction is not the consumer v1 trust mechanism;
- SWE-bench/Terminal-Bench framing is not the v1 wedge;
- coding competitors are not the v1 competitor set;
- the coding agent can later become an app on the same platform.

What survives from the coding-era work:

- greenfield spine discipline;
- generated dispatcher;
- JSONL sessions;
- tool registry;
- provider-neutral loop;
- anti-god-file CI;
- verify-before-claiming-done as a working discipline.

## Current Strategic Caveats

1. **User validation is missing.** The non-technical user thesis is reasoned, not tested.
2. **Wedge is too broad.** The first beachhead likely needs to be a bridge user: technical enough to tolerate early limitations, non-technical enough to value setup/trust.
3. **Security substrate is commoditizing.** MXC/Agent 365/OS-native intent systems are moving fast. Ride them where possible.
4. **Custom watchable sandbox is not the moat.** It is high-risk systems work and should not be built from scratch as the central differentiator.
5. **Provider plan access is volatile.** OpenAI and Anthropic plan access must be re-verified at implementation time.
6. **wotann portability is unproven.** There are clean islands, but "85% ports as-is" is not a verified estimate.

## Model Access Position

Support user-paid model access through provider adapters:

- ChatGPT/Codex plan access where allowed.
- Claude plan/Agent SDK access where allowed and metered.
- Raw API keys/local/other providers later.

Do not make any provider's subscription policy the spine. The core must remain policy-agnostic.

## Ecosystem Position

Ecosystem is a north star, not v1 marketplace scope.

For v1:

- consume MCP/SKILL-style capabilities when useful;
- keep clean extension seams;
- do not operate an open public marketplace;
- do not inherit OpenClaw/ClawHub-style supply-chain risk before containment, signing, review, and permissioning are mature.

## v1 Strategy

The only safe first implementation is the walking skeleton:

- provider-neutral loop;
- typed tool registry;
- append-only sessions;
- generated RPC dispatcher;
- immune-system checks;
- one provider adapter;
- one read-only/reversible useful verb.

Build the skeleton first. Use it to enforce discipline. Then choose whether to spend the next slice on validation, memory, trust UX, auth, or security based on evidence.

## Success Criteria For the Next Phase

The next phase should prove:

1. the spine can be built without repeating wotann's god-file/wire-later failure;
2. one useful task can run end-to-end with an auditable session record;
3. provider details stay outside core;
4. CI mechanically blocks the known failure modes;
5. the team has a concrete plan for user validation and security before deep computer-use.
