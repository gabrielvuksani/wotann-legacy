# Wotann legacy

> **No longer developed.** This is an earlier version of Wotann, kept for reference. It gets no new features and no fixes.

A personal AI agent that runs on your own computer and your own devices, and does
things for you. It is meant for everyone, not only developers. The architecture is
model-agnostic, so it is not tied to any single AI provider, and trust and security
are enforced in code rather than asked for in a prompt.

It runs as a background daemon on your Mac, with native macOS and iPhone apps that
pair directly to it over an encrypted peer-to-peer link. There is no account to sign
up for, and your data stays on your devices unless you let it leave.

## What it does today

- Remembers you across conversations with durable local memory (on by default), and
  carries a configurable persona, so it stays itself and stays grounded in what it
  already knows about you.
- Edits files for you, and every write can be undone.
- Acts on your Mac the way you would. It opens and drives real apps through the macOS
  accessibility and automation layer (reading on-screen controls, clicking, typing),
  and it has first-class tools for Finder, Spotlight, Calendar, Reminders, Notes, and
  the rest of the system. Each one is a typed tool with a fixed risk level, and the
  ones that change state ask before they run.
- Drives its own browser to read and act on real pages. It reads through the
  accessibility tree, clicks, types, submits forms, scrolls, follows new tabs, and
  works inside cross-origin iframes. It runs in a dedicated Chrome profile, never your
  own browser, and every outbound request is checked against a default-deny allowlist
  before it leaves the machine.
- Pairs with an iPhone over the same encrypted link, so you can start work at your desk
  and carry it with you. The phone can watch what the Mac is doing, hand it a task to
  run, and in Away Mode keep a conversation going against your provider directly when
  the Mac is asleep, parking anything that needs the Mac until it reconnects.
- Keeps working while you are away from the keyboard. It can hold the Mac available on
  AC power, wake it on a schedule to drain queued work, and run longer autonomous jobs
  against goals you set.
- Takes "handle this" from anywhere. Share text or a page to it from iOS and it queues
  the request, then drains it into a fresh conversation when you are back.

Anything that changes state asks first; anything that only reads does not. Every step
is written to an append-only session log you can read back.

## Layout

```
src/                the daemon: the pure agent loop plus the subsystems around it
  core/        the pure agent loop: a reducer over (state, event), neutral types, no I/O
  runtime/     the imperative shell: interprets each step, builds the prompt, calls the model and tools, persists
  tools/       a typed tool registry with deterministic risk levels and path-confinement guards;
               tools/macos holds the Mac-native hands (desktop control, Finder, Spotlight, Calendar, Reminders, ...)
  browser/     browser control over raw CDP: a dedicated profile, accessibility-tree perception, a default-deny allowlist
  memory/      durable memory (bun:sqlite + FTS5): the store, recall, and the remember/recall tools
  persona/     identity, soul, and voice: a value type, a pure renderer, a loader
  providers/   the ModelProvider interface and its adapters (chatgpt-subscription, openai-compatible, gemini, nvidia, local LM Studio/Ollama, scripted), the multi-provider store, and live model listings
  power/       keep-the-Mac-available and scheduled-wake control for working while away
  autonomy/    longer-running, goal-driven work
  sessions/    the append-only JSONL event log, source of truth and audit trail
  rpc/         the protocol and a generated dispatcher; chat send/approve/cancel and a per-session event hub
  daemon/      a loopback HTTP server: POST /rpc plus an SSE /events channel that streams turns; token and Host/Origin checks
  cli/         the command-line clients, in-process and remote
  config/      provider selection and workspace paths
               (plus access, artifacts, bridge, mcp, projects, recipes, session-imports, skills, stage, and upstreams alongside these)
apps/
  macos/       the native macOS app (Swift): the home for the daemon, with the full agent UI
  ios/         the native iPhone app (Swift), a paired companion, with a Share extension and a Live Activity
crates/
  wotann-net/  the peer-to-peer transport (Rust, over iroh): one core compiled for the Mac and for iOS so
               the apps connect to each other directly, without a relay holding your data in the middle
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
bun run daemon      # run the daemon the apps talk to
```

The `dogfood:*` scripts run real end-to-end turns against the live tools (browser
plans, desktop plans, model-driven plans). They are the proof that a capability works
against a real target, not just that its unit tests pass.

The native apps build from `apps/macos` (a Swift Package) and `apps/ios` (an Xcode
project); the peer-to-peer core builds from `crates/wotann-net` into the xcframework
the apps link against.

## Architecture

A handful of decisions hold the codebase together, and most are checked by the build
rather than left to discipline.

- Functional core, imperative shell. `src/core` is a pure reducer from `(state, event)`
  to the next step. All I/O lives in `src/runtime` and the adapters. The core never
  names a model provider; that lives only in `src/providers` and `src/config`, which is
  what keeps the agent model-agnostic.
- Trust is structural. Each tool has a fixed risk level. Reads run on their own;
  anything that changes state needs confirmation. Every step is appended to the session log.
- Local and peer-to-peer by default. The Mac and the iPhone connect directly over an
  encrypted link, with no account to sign up for and nothing of yours parked on a
  server in the middle. What is yours stays on your devices.
- Secure on the wire by default. The daemon binds to loopback only and still requires a
  32-byte token and a strict Host and Origin allowlist, so a web page on your machine
  cannot reach it.
- The browser is contained, not trusted. It runs in its own Chrome profile, and a
  default-deny allowlist is enforced in code before any navigation, so a prompt-injected
  page cannot reach an off-allowlist host.
- Immutable data. Domain values are read-only and updates return new values.
- Small files where it earns its keep. The TypeScript daemon and scripts hold a line
  budget the build enforces: no file under `src/` or `scripts/` goes past 800 lines,
  and one that gets close is a signal it is doing too much and should be split. This
  was the sprint heuristic that kept the daemon's core from sprawling the way its
  predecessor did. It is a guiderail for that TypeScript, not a hard cap on the Swift
  apps, where clarity and completeness come first.

The TypeScript checks under `scripts/` run in `bun test` and in CI, so these are build
failures, not reminders.
