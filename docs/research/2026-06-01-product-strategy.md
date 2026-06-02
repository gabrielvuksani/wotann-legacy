# Product Strategy — The Agent Harness

> Date: 2026-06-01 · Source: 3-workflow synthesis (app/UX, deep-wotann, competitive-field; ~2.8M tokens total) + the locked decision ledger.
> Companion: `2026-06-01-harness-research-synthesis.md` (architecture). This doc = positioning, white space, product experience, pricing, and open strategic decisions.
> **AUDIT NOTE 2026-06-02:** Superseded for consumer v1. This file was written for a coding-harness framing and contains stale/fabricated competitive claims. Preserve only as background for the later coding-agent app. Current routing is in `HANDOFF.md`.

## 1. Positioning (one line)

> **"The agent harness you own. Frontier power, any model, every device — and it proves its work."**

NOT a faster Cursor. NOT an AI IDE. NOT a wrapper. It is the **conductor / control-plane that sits ABOVE the editor and ABOVE any single model lab.** The field's own verdict (mid-2026): *"the frontier model is increasingly the commodity; the durable value is the harness around it."* We build that harness.

**The four-word wedge stack:** `OWN-ENGINE · MODEL-AGNOSTIC-FRONTIER-FIRST · VERIFY-BY-REPRODUCTION · CROSS-DEVICE`. Trust is the **headline**; own-engine + cross-device + hybrid-auth are *why the trust claim is credible and uncopyable.*

## 2. The white space — where we are genuinely uncontested

Verified across the whole field. Each is empty *and* defensible:

1. **Verify-by-reproduction as the product contract** — the single emptiest lane. *Every* harness says "done" and treats "agent says it passed" as truth; agents are documented to **fabricate execution traces**. 96% of devs don't fully trust AI code (Sonar 2026). No shipping product makes *"we re-ran it in a clean sandbox — here's the failing→passing test + diff + logs + cost"* the **default output of every task.** This is simultaneously the **#1 trust wedge AND the #1 benchmark-accuracy lever** (execution-based selection tops leaderboards; CodeMonkeys left 15pts on the table from weak selection alone).
2. **Own-engine daemon + Tailscale relay + native thin clients** — structurally validated by the **death of Terragon AND vibe-kanban (both shut down 2026)**: "run Claude Code in the cloud → PR" is a thin wrapper with *no moat*. "Your engine, your machine, your relay — can't be acqui-hired away" is a position no incumbent can copy without abandoning their model.
3. **Per-provider hybrid auth** (real `claude` CLI delegation + Codex-OAuth + API keys + local own-loop) — only Augment's BYOA is adjacent. Single-model-lab tools *structurally cannot* match this.
4. **Cross-device "one agent, one session, every device, your network"** with native edit/steer/approve — uncontested past Cursor's no-edit-PWA ceiling.
5. **Key-free casual on-ramp to frontier autonomy** — the entire powerful tier gates on a paid sub or API keys up front. This quadrant is empty.
6. **Neutral cross-vendor conductor** — fan one task to Claude Code + Codex + local, arena-compare, pick the *execution-verified* winner. Uncontested for a non-model-vendor.

## 3. What NOT to fight (crowded / lost — every hour here is wasted)

- **Inline autocomplete & IDE polish** — LOST (Cursor Tab, Zed Zeta2). Being another VSCode fork is a dead end.
- **Raw model quality / a house model** — crowded, unnecessary early. Frontier is commoditizing. Be best-frontier-by-default with clean local swap; don't build a model.
- **Parallel-subagent count** — un-winnable vs a frontier lab (Cowork runs hundreds). Compete on *trusted* parallelism, not count.
- **Provider breadth alone** — table-stakes (Cline 30+). The differentiator is hybrid *auth* on top.
- **Async cloud agents / MCP / spec-driven / better-review / memory-RAG breadth** — table-stakes or crowded. Required entry tickets, not wedges.

## 4. The product experience — one product, two dials

The casual-vs-pro tension is solved by **progressive disclosure along two orthogonal dials** (never a separate pro app or paywalled tier):

- **DIAL 1 — Autonomy (the trust ladder):** `Ask → Auto-accept-edits → Plan → Auto (classifier-gated) → Yolo`. One switcher next to Send (Cmd+Shift+M). *This is the casual↔pro axis.* Casual lives at Plan/Ask; pro climbs to Auto/Yolo.
- **DIAL 2 — Model/compute:** `"Auto" router default (provider hidden) → named tiers (fast/balanced/deep) → Arena/Best-of-N + per-role pinning` for pros.

**Casual path (the 80%):** pick a folder → type a sentence → get a **plan you approve** → see **proof** (diff + screenshots + verification recording) → click **Apply / Ship-PR**. Never sees worktrees, providers, MCP, or permission internals.

**Pro path (same canvas, opt-in layers):** worktree/container parallelism, Arena multi-model bake-offs, the full permission ladder + per-tool approval, MCP/skills/hooks, command palette, PTY terminal + "Open in your IDE", headless web-serve, channel triggers, scheduled runs.

**Surface model:** a **unified agent BOARD as home** (status-grouped: Waiting/In-Progress/Review/Idle, casual verb labels, live counts), not a chat box. Each run renders as a **reviewable artifact sequence** (Task List → Plan → Diff → Screenshots → verification recording → Walkthrough) reviewed like a PR — **the plan is the primary human checkpoint.** Non-blocking comment-on-artifact (click a diff line / screenshot region, type feedback, agent ingests without halting).

## 5. The three cross-device primitives

1. **Relay** — phone/web as a live *window* into the running LOCAL session (Jean's proven trick: `--headless --host --port` serving the same UI over HTTP+WebSocket with token auth, Tailscale-bindable, per-session ring buffers with `{replay, last_seq}` so a phone reconnects mid-stream). Outbound-only, no inbound ports; **only screenshots/terminal/diffs/approvals stream to the phone — sensitive files/creds stay on the host.** This gives "mobile" with no native app and no A2UI detour for v1.
2. **Teleport** — bidirectional local↔cloud handoff (push a run to a cloud VM to continue offline; pull it back *with branch + transcript*).
3. **Capture** — the channel gateway (Telegram/Slack/Discord) as idea-intake: "@harness build X" kicks off a run where the context lives; PR + artifacts return to the channel.

**Mobile ceiling, set honestly:** monitor + redirect + approve + capture — *not* "code from your phone." Approvals arrive as **actionable cards** (approve/deny, view live screenshots, redirect by typed reply).

## 6. The trust UX (where the wedge lives in the UI)

- **Layer 1 — Verify-by-reproduction** = the proof-bundle artifact stack; the **verification recording** (agent spins up the app, drives a browser, records it working) converts "trust me" into observable evidence. Non-bypassable `after_agent` gate + a cheap **execution-free critic pre-screen** (R4P: 72% acc, 50× faster than re-running) to keep it affordable.
- **Layer 2 — Diff review** = the net, not the main loop. (Anti-pattern: a gorgeous diff viewer that pins the human at the lowest rung. Move primary control UP to plans/merge-gates.)
- **Layer 3 — Permissions** = the graduated ladder backed by a **REAL OS-grounded sandbox + a shell-AST command parser** — *never* prefix-match theater (Cursor's CVE-2026-22708; Antigravity's auto-approve that still prompted). **If we can't build the correct permission engine, we ship without auto-run rather than with allowlist theater.**

## 7. Pricing & business model

- **Lead:** ride the user's own subscriptions/keys (real `claude` CLI delegation + Codex-OAuth + API keys + local) = **zero platform markup, no second opaque meter.** Directly attacks the field's #1 pain ("my bill exploded" — universal).
- **Primary revenue:** a **flat "Engine" subscription** for the harness itself (daemon + relay + proof bundles + orchestration + cross-device + memory), **decoupled from model spend** (token-coupled pricing is a landmine — provider economics are still subsidized). Anchor well under the universal $200 power-user ceiling.
- **Secondary:** managed-relay / cloud-async tier (for non-self-hosters); team/enterprise (SSO, audit, shared proof-bundle history — real headroom: Augment Enterprise $60k–240k/yr, Devin $100k+).
- **Never:** an opaque credit pool — it forfeits the trust wedge instantly. Only Amp's zero-markup pass-through is trusted; match its spirit for the key-free path.

## 8. The engine build-kit (historical coding-era notes — not current proof)

**AUDIT CORRECTION 2026-06-02:** The prior "ForgeCode 58% -> 82% Terminal-Bench" claim was identified as fabricated/conflated in `2026-06-02-audit-verdict.md`. Do not cite it. The mechanisms below are retained only as historical coding-app ideas, not as validated benchmark proof for consumer v1:

- **Reliability trio:** DoomLoop detection (`[A,A,A]` + `[A,B,C,A,B,C]`), per-tool retry annotation, diminishing-returns guard.
- **Pre-completion checklist** (refuse first "done," force a verified second), **environment bootstrap** (+3–4pp), **marker-polling shell** (no fixed sleeps → `Bun.spawn`), **TTSR** (regex rules firing mid-stream at zero idle cost), **hash-anchored editing** (LLMs can't count lines), **deterministic 5-stage compaction**, **lazy tool activation**, **file-based plan + session-recovery**.
- Adopt LangChain v1's ~18 middleware as *opt-in* defaults around a tight loop; native MCP client+server + A2A + OpenTelemetry from day one. Verification/selection is the binding constraint, not generation.

## 9. Validation: the vision was always right; only the execution failed

The competitive agent independently found that wotann's corpus *already names* the white-space wins as features: proof bundles, dispatch-plane + arena + council, KAIROS daemon + 3-surface RPC + Tailscale, capability equalization, the Workshop board, channel gateway, command palette, incognito chat. **wotann was building the right product** — it died of god-files, build-then-wire, and 5-surface scope sprawl, not of a wrong thesis. The greenfield rebuild keeps the *thesis and the ideas*, discards the *entangled code*, and ships the four-thing wedge end-to-end before anything else.

## 10. Open strategic decisions (Gabriel's calls)

1. **ICP / lead-with** — burned-by-consolidation senior eng (own-engine/stability) · privacy buyer · key-free casual majority. First 1,000 users + launch message must pick one.
2. **OSS stance** — OSS-core + paid relay/cloud (maximizes "can't-be-acqui-hired" trust; the dead competitors open-sourced *on death*) vs closed.
3. **Surface primacy / v1 surface** — GUI-first as the casual face vs CLI/TUI-first as the pro engine. (Reconsidered: the casual + cross-device + trust wedge largely *lives in the GUI*.)
4. **Naming & voice** — NEXUS (utilitarian) vs WOTANN (mythic, "All-Father") vs fresh.
5. **Verification depth for v1** — full self-driving verification *recording* vs screenshots + test-output.
6. **Scope cuts** — what's deferred (24-channel gateway, voice, fine-tuning, RL, graph-RAG) to ship the wedge sharply.
