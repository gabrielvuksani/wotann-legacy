# Personal AI Agent - v1 Working Spec

> Date: 2026-06-02  
> Audit status: corrected after handoff audit. Use with `HANDOFF.md`. This is a working spec, not proof that the full v1 scope is feasible.

## Product

A personal AI agent that lives on the user's computer and does things for them: better Hermes Agent + OpenClaw, usable from technical users to non-technical family members.

This is not a coding tool in v1. A coding agent is a later ecosystem app.

## Current Build Principle

Build a clean, provider-neutral spine first. Treat every larger product ambition as earned only after the spine and its discipline are proven.

The safe first implementation is substrate-independent:

- no deep desktop control
- no custom watchable sandbox
- no public marketplace
- no bulk wotann port
- no cross-platform packaging before the daemon/RPC contract works

## Greenfield Spine

The new code owns these pieces from scratch:

- `core/`: loop types, immutable value types, `NextStep` ADT (`FinalOutput | Handoff | RunAgain | Interruption`)
- `tools/`: typed registry, tool definitions, permission/risk classification
- `sessions/`: append-only JSONL session store
- `rpc/`: protocol and generated dispatcher from `rpc/methods/*`
- `providers/`: provider-neutral interface plus adapters outside core
- `tooling/`: mechanical CI guards

Mechanical guards from the first change:

- 800-line file gate
- generated dispatcher check
- wired-or-deleted check
- provider-name grep outside adapter/config areas
- decision-lock registry
- no hand-grown god router

## wotann Port Policy

wotann is a source of candidate leaf modules, not a proven 85% port.

Verified facts support clean subsystem islands:

- memory, providers, computer-use, security/sandbox/hooks, identity/personality, voice, skills, MCP/browser/auth/session are plausible candidates.
- giant files (`src/index.ts`, `src/daemon/kairos-rpc.ts`, `src/core/runtime.ts`) are leave-behind spine/wiring debt.

Before porting broadly, run a hardest-10 spike:

1. choose the most coupled modules, not the easiest modules;
2. port them onto the new spine;
3. add tests;
4. measure actual effort and contract friction;
5. update the port plan from evidence.

## Model Access

Model access is adapter-based:

- OpenAI/ChatGPT plan access is a candidate path via Codex-plan support; re-check current docs/terms before implementation.
- Claude plan/Agent SDK access is a candidate path, but as of 2026-06-02 the relevant plan-credit path is scheduled/effective June 15, 2026 and metered. Re-check before implementation.
- Raw keys, local models, and other providers are later.

Core must never depend on these policies.

## Trust Model

Consumer v1 trust is:

- preview before consequential action
- confirm for irreversible or externally visible actions
- undo where possible
- activity log
- provenance / what was read and changed
- honest failure and unknown states

Do not use verify-by-reproduction as the consumer v1 trust mechanism. That belongs to the later coding app, where tests/builds make reproduction meaningful.

## Security Direction

Security must be structural:

- process/OS containment where possible
- default-deny egress unless deterministic policy opens a specific path
- credential broker rather than raw secret exposure
- prompt-injection quarantine and secret scanning as supporting controls, not the boundary
- plain-English consent based on deterministic risk classification

Ride platform substrate such as MXC/Agent 365/OS-native intent systems where mature. Do not make custom cross-platform sandboxing the moat.

## Cross-Platform Scope

The product ambition is macOS + Windows + iOS.

Clarification:

- macOS/Windows are daemon targets.
- iOS is a thin control surface.
- full deep-desktop and watchable-sandbox parity across OSes is not proven day-one feasibility.

Build order must not treat "cross-platform ambition" as permission to create three half-wired surfaces.

## Walking Skeleton

First executable slice:

1. Bun/TS project and tests.
2. Immune-system checks wired.
3. Provider-neutral loop/tool/session/RPC spine.
4. One provider adapter.
5. One read-only/reversible verb: "find and summarize something on my computer or the web."
6. Minimal client call path that proves request -> loop -> tool/provider -> session log -> response.

Done means tests pass and CI guards run locally.

## Deferred Until Proven

- deep desktop computer-use
- watchable sandbox
- Windows/macOS parity
- iOS packaging
- relay
- voice
- proactive iOS home
- public skill/app marketplace
- bulk wotann module import
- coding-agent app

These are not cut from the vision. They are sequenced behind a working spine, validation, and concrete security architecture.
