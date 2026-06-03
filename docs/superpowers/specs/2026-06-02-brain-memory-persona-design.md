# The Brain — Durable Memory + Personality Triad (v1 design)

> Date: 2026-06-02 · Status: design, ready to build. Implements **Step 2 of the v1
> build order** ("port the brain") from `HANDOFF.md` §6. Grounded in a full recon of
> wotann's `src/memory/` + `src/identity/` (see "Recon basis" below), not assumptions.

## Goal

Give the agent a memory that is **on by default** and a **personality** that is
consistent and configurable — so it feels like *a companion that remembers you*,
on any model. Outcome target (HANDOFF §6 Step 2): durable memory + the persona
triad, fully wired and proven, before the hands (computer-use) come next.

## Recon basis (what wotann actually does — corrected)

A thorough read of wotann's brain found three *different* layer taxonomies that an
earlier note had conflated into a wrong "4-layer" model. The one that matters — the
prompt-assembly pipeline (`context-builder.ts:133 buildMemoryContext`) — is **three
layers**: (1) always-loaded **blocks** (Letta-style `human`/`persona`/… slots) →
(2) folded source-file signatures → (3) **recall hits** (FTS5 search on the message).

Other findings that shape this design:

- **Coupling is minimal.** ~70/80 memory files import nothing from wotann's spine;
  the giant `store.ts` (4,665 lines) is a monolith but imports no runtime. → *Re-derive
  a thin store; port the clean leaf ideas.*
- **Storage** = `better-sqlite3` + FTS5, with a 3-tier vector stack (HF local
  embeddings → optional `sqlite-vec` → **zero-dep pure-TS TF-IDF**) that **honestly
  falls back to FTS5** when natives are absent. → *We start at the FTS5 floor; vectors
  sit behind the same `search()` seam.*
- **Persona** = `Identity {name, role, soul, persona}` from `IDENTITY.md`/`SOUL.md`
  + YAML persona configs + pure role-template data. The wired renderer is a
  *prompt-module*; the old `loadBootstrapFiles`/`buildIdentityPrompt` path is
  `@deprecated`. → *Re-derive a clean triad + pure renderer; ignore the deprecated path.*

## Scope

**In (this slice):** a complete, wired, tested vertical slice —

- A durable, local **memory store** (`bun:sqlite` + FTS5, zero new deps).
- **Auto-recall** before every turn: the agent always sees a "what I know about you"
  profile block + memories relevant to the current message.
- Two **memory tools** the model drives: `remember` (save a durable fact) and
  `recall` (search memory on demand). Both `safe` (they touch only the user's own
  local store).
- The **personality triad** — `Persona { identity, soul, voice }` — as an immutable
  value type with a **pure renderer** to a system-prompt fragment, sensible defaults,
  and a disk loader (`.agent/persona.json`) with fallback.
- Wiring so memory + persona are **on by default**, with the pure `core/` reducer
  **unchanged**.

**Out (deferred behind clean seams — re-derive from wotann later, evidence-first):**
vector/embedding recall (FTS5 now, `search()` interface stable), knowledge graph /
bi-temporal edges, RAPTOR/mem-palace hierarchies, cross-encoder reranking, folded
source-file context (a coding-tool layer), model-assisted memory extraction, and the
provider **fallback chain** (the other half of Step 2 — built immediately *after* this
slice, not in it). None are cut; each is sequenced behind a proven base.

## Architecture (on this spine)

Memory and persona are **imperative-shell** concerns. They never enter `core/`
(locked decision D1) — the pure reducer keeps seeing one `system` message; the shell
just makes that message richer. Two new top-level dirs, peers of `tools/`/`sessions/`:

```
src/memory/
  types.ts     MemoryRecord (immutable), MemoryKind, MemoryStore interface, inputs
  store.ts     bun:sqlite + FTS5 store: remember / search / profile / forget / close
  recall.ts    PURE buildMemoryContext(profile, recalled) -> bounded <memory> block
  tools.ts     `remember` + `recall` tools (defineTool; read ctx.memory)
  index.ts     openMemoryStore() + memoryTools() wiring

src/persona/
  types.ts     Persona { identity, soul, voice } (+ sub-types), immutable
  render.ts    PURE renderPersona(persona) -> system-prompt fragment
  defaults.ts  the default persona (warm, plain-spoken, for-everyone)
  load.ts      loadPersona(path) -> disk override merged over defaults, with fallback
  index.ts     re-exports

src/runtime/
  brain.ts     composeSystemPrompt(persona, store, operational) -> (userText) => string
               (persona fragment + operational instructions + live memory context)
```

### The integration seam (small, surgical)

The pure core is untouched. Minimal shell edits:

- `tools/types.ts` — `ToolContext` gains `readonly memory?: MemoryStore` (mirrors how
  `root` already flows per-invoke). Tools that don't need it ignore it.
- `runtime/services.ts` — `RuntimeServices` gains `readonly memory?: MemoryStore` and
  `readonly composeSystemPrompt?: (userText: string) => string | Promise<string>`.
- `runtime/driver.ts` — if `composeSystemPrompt` is present, seed
  `initialState(await composeSystemPrompt(userText))` instead of the static prompt;
  pass `memory` in the per-invoke `ToolContext`. (Recall must happen *inside* the turn
  because it depends on `userText`; capture happens via the `remember` tool.)
- `index.ts` (composition root) — open the store, load the persona, build
  `composeSystemPrompt`, add the memory tools, pass `memory`. **On by default**;
  `AGENT_MEMORY=off` opts out.
- `config/config.ts` — add `memoryPath` (`.agent/memory.db`) and `personaPath`
  (`.agent/persona.json`); keep `DEFAULT_SYSTEM_PROMPT` but recast it as the
  *operational* instructions that the persona fragment precedes.

### Data shapes (immutable)

```ts
type MemoryKind = "profile" | "preference" | "fact" | "episode";

interface MemoryRecord {
  readonly id: string;          // stable, content-derived or uuid
  readonly kind: MemoryKind;
  readonly text: string;        // one fact, first-person about the user
  readonly source: string;      // sessionId or "user"
  readonly createdAt: string;   // ISO-8601
}
```

`profile` + `preference` are the always-loaded "what I know about you" block;
`fact` + `episode` are recalled by relevance. Dedupe on normalized `(kind, text)`.

### The final system context (assembled in the shell, per turn)

```
<persona>      who I am · my values (soul) · my voice/audience        (pure render)
<operational>  how I use tools, cite sources, never fake an action     (config)
<memory>       what I know about you (profile) + relevant recalls       (store+recall)
```

→ passed as the single `system` message to `initialState`. Core none the wiser.

## Immune-system compliance

- **D1 core-purity:** memory/persona live in `src/memory/` & `src/persona/` + the
  shell; nothing in `core/` imports them, none names a provider. ✓
- **D2 ≤800 lines:** every file is small (store ~200, others <120). The 4,665-line
  monolith is explicitly *not* ported. ✓
- **D3 wired-or-deleted:** every new module is imported by the composition root or a
  sibling; tools are added to the registry. ✓
- **D4 generated dispatcher:** no new RPC method in this slice → untouched. (A
  `memory.*` RPC method is a later nicety.) ✓
- New prose decision in `DECISIONS.lock.md`: **"Memory & persona are shell-side; the
  pure core never imports them."**

## Test plan (TDD — RED→GREEN per module)

- `recall.test.ts` — empty inputs → empty string (no fabricated wrapper, per wotann's
  own test); profile-only; recall-only; both; ordering; bounding.
- `store.test.ts` — remember+search round-trip (FTS5 match); dedupe; profile filter;
  forget; isolation in a temp DB file; FTS5 operator-char sanitisation (wotann hit
  `fts5: syntax error` on raw input — we sanitise).
- `memory/tools.test.ts` — `remember` persists & is then searchable; `recall` returns
  hits; both are `safe`; missing `ctx.memory` fails as a value, never throws.
- `persona/render.test.ts` — deterministic fragment; name-present vs name-absent;
  values & voice rendered; empty persona → minimal sane prompt.
- `persona/load.test.ts` — defaults when no file; disk override merged; malformed file
  → fall back to defaults (never crash a turn).
- `runtime/brain.test.ts` — composeSystemPrompt fuses persona+operational+memory; a
  message with no relevant memory still yields persona+operational.
- `runtime/driver.test.ts` (extend) — with `composeSystemPrompt`, the seeded system
  message contains the recalled memory; the `remember` tool writes to `ctx.memory`.

## Recon-derived port order (followed)

1. Pure leaves first: the `buildMemoryContext` idea → `recall.ts` (made fully pure —
   wotann's calls `renderActiveBlocks()` fs I/O internally at line 153; we take blocks
   as an **input** instead). 2. Thin store re-derived against `bun:sqlite`. 3. Block
   "what I know about you" as the `profile` projection. 4. Persona triad + pure render
   (skip the `@deprecated` bootstrap). 5. Tools + wiring. Vectors/KG/rerank deferred
   behind the `search()` seam.

## Done means

`bun run verify` green (new tests included), and a live turn where the agent recalls a
fact the user told it in a previous turn — proven, not asserted.
