# agentic-agent

A personal AI agent that lives on your computer and *does things for you* — for
everyone, from the technical user to a non-technical family member. Cross-platform
and **model-agnostic by construction**. Trust and security are structural
guarantees, not prompt wording.

> **Status:** walking skeleton (v0.0.1). This is the clean greenfield *spine* — the
> agent loop, typed tool registry, durable sessions, a generated RPC dispatcher, a
> provider-neutral model interface, a secure loopback daemon, and one reversible
> verb (*find & summarize on your computer*), end-to-end — with a structural
> immune system wired in from commit #1. Deep-desktop control, the watchable
> sandbox, cross-platform clients, and the proactive iOS surface come later, as
> plugins on this spine. See `docs/superpowers/specs/2026-06-02-personal-agent-v1-design.md`.

## The spine at a glance

```
src/
  core/        functional core — pure agent loop, NextStep ADT, neutral domain types
  tools/       typed tool registry, deterministic risk + path-confinement guards
  sessions/    append-only JSONL event log (source of truth + audit trail)
  providers/   provider-neutral ModelProvider interface + adapters (scripted, openai-compatible)
  runtime/     imperative shell — interprets NextStep, calls the model/tools, persists
  rpc/         protocol + GENERATED dispatcher (router is data, never hand-grown)
  daemon/      loopback-only HTTP server, 32-byte token, Host/Origin allowlist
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
