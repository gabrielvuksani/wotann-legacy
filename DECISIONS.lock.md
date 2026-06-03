# Decision Lock

> Locked architectural invariants. Each machine-checked invariant below names the
> deterministic guard that enforces it. `scripts/check-decision-lock.ts` verifies
> that every `enforced-by:` points at a guard that actually exists — so a locked
> decision can never silently lose its enforcement (guards-as-guarantees).
>
> Changing an invariant means changing the guard *and* this file in the same
> commit, deliberately. That friction is the point: it is what wotann lacked when
> its stated rules rotted while three god-files grew to 14k+ lines.

## Enforced invariants (machine-checked)

### D1 · model-agnostic-core
Nothing under `src/core/` may reference a model provider by name (no `openai`,
`anthropic`, `claude`, `gpt`, `gemini`, …). The core sees only the provider-neutral
`ModelProvider` interface. Provider names live exclusively in `src/providers/`.
- enforced-by: check-core-purity

### D2 · file-size-budget
No source file exceeds 800 lines. A file approaching the budget is a signal it is
doing too much and must be split. (wotann died of 14,312-line files.)
- enforced-by: check-file-size

### D3 · wired-or-deleted
Every non-entry, non-generated source module under `src/` is imported by at least
one other non-test production module. Dead code is deleted, not parked.
- enforced-by: check-wired

### D4 · generated-dispatcher
The RPC router is generated from `src/rpc/methods/*`, never hand-edited. The
committed `dispatcher.generated.ts` must byte-match a fresh generation. The router
is data, not a hand-maintained switch statement.
- enforced-by: check-dispatcher

## Architectural decisions (prose; not machine-parsed)

- **Functional core, imperative shell.** `src/core/loop.ts` is a pure reducer
  `(state, event) -> { state, next }`. All I/O lives in `src/runtime/` and adapters.
- **Provider auth behind adapters.** Provider selection and credentials live in
  `src/providers/` + `src/config/`, never in core. The product is model-agnostic by
  construction so it survives the volatile provider-policy landscape.
- **Trust is structural, not a model claim.** Tool risk is classified
  deterministically; reversible actions run, irreversible ones require confirmation;
  every step is appended to a durable session log (the audit trail).
- **Secure transport even on localhost.** The daemon binds loopback only, requires a
  32-byte bearer token even on 127.0.0.1, and enforces a strict Host + Origin
  allowlist — closing the 1-click-localhost-RCE class that hit this product's
  predecessors.
- **Immutability.** Domain data is `readonly`; updates return new values. Enforced by
  `strict` + `readonly` types and reviewed in code, not mutated in place.
- **Memory & persona are shell-side.** Durable memory (`src/memory/`) and the persona
  triad (`src/persona/`) are imperative-shell concerns: they do I/O (SQLite, disk) and
  are assembled into the system prompt inside `src/runtime/`. The pure core never
  imports them — it only ever receives the resulting string. Recall is FTS5 today; a
  vector backend can slot in behind `MemoryStore.search()` without touching a caller.
- **Browser actions are contained, not trusted.** Browser computer-use (`src/browser/`)
  runs in the agent's *own* dedicated Chrome profile (its own authorized logins; never
  the user's real browser window/profile), driven over raw CDP. A **default-deny domain
  allowlist is enforced in deterministic code before navigation** — a prompt-injected
  model cannot reach an off-allowlist site, and `file:`/`data:` schemes are refused.
  Perception is the accessibility tree, not screenshots; reads are `safe`, state-changing
  actions are `caution` behind the consent gate. (The 2026 evidence is one-sided that
  acting in the user's real browser is the prompt-injection trap; containment is the moat.)
