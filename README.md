# agentic-agent

A personal AI agent that lives on your computer and *does things for you* — for
everyone, from the technical user to a non-technical family member. Cross-platform
and **model-agnostic by construction**. Trust and security are structural
guarantees, not prompt wording.

> **Status:** walking skeleton + the brain (v0.0.1). The clean greenfield *spine* —
> agent loop, typed tool registry, durable sessions, a generated RPC dispatcher, a
> provider-neutral model interface, a secure loopback daemon, and one reversible verb
> (*find & summarize on your computer*) — plus **durable memory that's on by default**
> (bun:sqlite + FTS5: it remembers you across conversations) and a **configurable
> persona**, end-to-end, with a structural immune system wired in from commit #1. It
> also has its first **hands**: reversible file write/undo, and a **browser that opens
> its own window to read pages** — both behind a consent/allowlist gate. Deeper
> computer-use (clicking/typing), the watchable sandbox, cross-platform clients, and the
> proactive iOS surface come next, as plugins on this spine. See the specs under
> `docs/superpowers/specs/` (personal-agent v1, the brain, and browser computer-use).

## The spine at a glance

```
src/
  core/        functional core — pure agent loop, NextStep ADT, neutral domain types
  tools/       typed tool registry, deterministic risk + path-confinement guards
  memory/      durable memory (bun:sqlite + FTS5): store, pure recall builder, remember/recall tools
  persona/     the personality triad (identity · soul · voice): value type + pure renderer + loader
  browser/     browser computer-use (read slice): dedicated-profile Chrome over raw CDP, a11y perception, default-deny allowlist
  sessions/    append-only JSONL event log (source of truth + audit trail)
  providers/   provider-neutral ModelProvider interface + adapters (scripted, openai-compatible, chatgpt-subscription)
  runtime/     imperative shell — interprets NextStep, composes persona+memory into the prompt, calls model/tools, persists
  rpc/         protocol + GENERATED dispatcher (router is data); chat.send/approve/cancel + a per-session event hub (turns)
  daemon/      loopback HTTP server: POST /rpc + an SSE GET /events channel that streams turns; 32-byte token, Host/Origin allowlist
  cli/         the desktop chat client (skeleton channel)
  config/      provider selection + workspace root (the only place that names providers)
scripts/       the immune system: file-size, wired-or-deleted, core-purity, dispatcher-fresh, decision-lock
```

## Develop

```sh
bun install
bun run verify      # gen + typecheck + immune-system checks + tests (the full gate)

bun test            # tests only
bun run check       # immune-system checks only
bun run gen         # regenerate the RPC dispatcher
bun run typecheck   # tsc --noEmit

bun run cli --demo  # run a find-&-summarize turn with the deterministic scripted brain (no API key)
bun run cli         # run against a real model when a provider is configured (see config)
```

## Principles (locked)

See [`DECISIONS.lock.md`](./DECISIONS.lock.md). In short: the core names no provider;
no file over 800 lines; no orphan modules; the RPC router is generated; trust and
transport security are structural. Each is enforced by a deterministic guard that
runs in `bun test` and CI — a rule the build fails on, not a rule a human must
remember.
