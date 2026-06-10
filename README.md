# agentic-agent

A personal AI agent that runs on your own computer and does things for you. It is
meant for everyone, not only developers. The architecture is model-agnostic, so it
is not tied to any single AI provider, and trust and security are enforced in code
rather than asked for in a prompt.

## What it does today

- Remembers you across conversations with durable local memory (on by default), and
  carries a configurable persona.
- Edits files for you, and every write can be undone.
- Drives its own browser to read and act on real pages. It reads through the
  accessibility tree, clicks, types, submits forms, scrolls, follows new tabs, and
  works inside cross-origin iframes. It runs in a dedicated Chrome profile, never your
  own browser, and every outbound request is checked against a default-deny allowlist
  before it leaves the machine.
- Runs as a background daemon that clients talk to over a small RPC and SSE protocol.
  The bundled CLI client streams a turn as it happens, asks before anything
  irreversible, queues a second message behind the current one, and stops cleanly.

Anything that changes state asks first; anything that only reads does not. Every step
is written to an append-only session log you can read back.

## Layout

```
src/                the daemon's spine (plus access, artifacts, autonomy, bridge, mcp, projects,
                    recipes, session-imports, shared, skills, stage, and upstreams alongside it)
  core/        the pure agent loop: a reducer over (state, event), neutral types, no I/O
  tools/       a typed tool registry, deterministic risk levels, path-confinement guards
  memory/      durable memory (bun:sqlite + FTS5): the store, recall, and the remember/recall tools
  persona/     identity, soul, and voice: a value type, a pure renderer, a loader
  browser/     browser control over raw CDP: a dedicated profile, accessibility-tree perception, a default-deny allowlist
  sessions/    the append-only JSONL event log, source of truth and audit trail
  providers/   the ModelProvider interface and its adapters (chatgpt-subscription, openai-compatible, gemini, nvidia, LM Studio/Ollama local, scripted) plus the multi-provider store and live model listings
  runtime/     the imperative shell: interprets each step, builds the prompt, calls the model and tools, persists
  rpc/         the protocol and a generated dispatcher; chat.send/approve/cancel and a per-session event hub
  daemon/      a loopback HTTP server: POST /rpc plus an SSE /events channel that streams turns; token and Host/Origin checks
  cli/         the command-line clients, in-process and remote
  config/      provider selection and workspace paths
scripts/       the immune system: file size, wired-or-deleted, core purity, generated freshness, and a dozen more contract guards
```

## Develop

```sh
bun install
bun run verify      # generate, typecheck, run the checks, run the tests

bun test            # tests only
bun run check       # the structural checks only
bun run gen         # regenerate the RPC dispatcher
bun run typecheck   # tsc --noEmit

bun run cli --demo "find my notes"  # one scripted-brain turn, no API key needed
bun run cli "..."   # run against a real model once a provider is configured
```

## Architecture

A handful of decisions hold the codebase together, and most are checked by the build
rather than left to discipline.

- Functional core, imperative shell. `src/core` is a pure reducer from `(state, event)`
  to the next step. All I/O lives in `src/runtime` and the adapters. The core never
  names a model provider; that lives only in `src/providers` and `src/config`, which is
  what keeps the agent model-agnostic.
- Trust is structural. Each tool has a fixed risk level. Reads run on their own;
  anything that changes state needs confirmation. Every step is appended to the session log.
- Secure on the wire by default. The daemon binds to loopback only and still requires a
  32-byte token and a strict Host and Origin allowlist, so a web page on your machine
  cannot reach it.
- The browser is contained, not trusted. It runs in its own Chrome profile, and a
  default-deny allowlist is enforced in code before any navigation, so a prompt-injected
  page cannot reach an off-allowlist host.
- Immutable data. Domain values are read-only and updates return new values.
- Small files. No source file goes past 800 lines; when one gets close, it gets split.

The checks under `scripts/` run in `bun test` and in CI, so these are build failures,
not reminders.
