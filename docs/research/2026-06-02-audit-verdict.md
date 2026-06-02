# Red-Team Audit Verdict — Brutally Honest

> Date: 2026-06-02 · Source: 14-agent free-text adversarial audit (~2M tokens, web-verified) + my own assessment.
> Recommendation: **PROCEED-WITH-CHANGES after a 1-week kill-shot gauntlet. Do NOT start the full build as specified.**
> **AUDIT NOTE 2026-06-02:** This audit targeted the earlier coding-harness strategy. Engineering cautions and coding-app intelligence are useful; the market framing does not define consumer personal-agent v1. Current routing is in `HANDOFF.md`.

## One-line truth
We correctly diagnosed why the **code** died three times and built a superb immune system against it — but not why the **strategy** would die: we picked the exact OSS-+-flat-sub-+-free-majority model that just killed the two companies we cited as validation, planted our flag on three lanes that filled in *while we were writing*, and scoped a v1 larger than the one that buried wotann. The engineering is solid; the strategy needs surgery before code.

## The 4 kill-shots
- **KS-1 — Business model = the one that killed Terragon + vibe-kanban.** Both died "couldn't monetize free users" — both were clean OSS. Our model (fully-OSS + zero-markup BYO + flat "engine" sub + key-free casual funnel) is *more* free-heavy, and the wedge (verify) lives in the OSS core, so the payable thing is free. → **open-core, not fully-open.**
- **KS-2 — Three of four wedge pillars are already shipped by the biggest players.** Cross-device = **Anthropic Claude Code Remote Control** (Feb 2026). Conductor+arena+cross-device = **GitHub Agent HQ** (Feb 2026). Hybrid-auth/ride-your-sub = **goose** (Block→Linux Foundation, 38k★). Plus **deer-flow 2.0** (ByteDance, 70k★, ~90% of our surface — and it was in our OWN monitor list), **Happy**, **MobileCLI**, **emdash**, **t3code**. The "uncontested white space" as framed is false.
- **KS-3 — Claude zero-markup is dead for programmatic use as of June 15 2026.** `claude -p` / Agent SDK → separate metered pool at full API rates. Only *interactive* CLI stays on subscription (fragile). → **OpenAI/Codex-OAuth + key-free + local become the spine; `claude-cli` is a removable adapter, never a headline.**
- **KS-4 — This is attempt #4, and v1 scope is bigger than what killed #3.** v1 = engine + verify + sandbox + shell-AST + 5-adapter hybrid-auth + web board + CLI + day-1 iOS + relay = ~7 products, honestly 60–120K lines, not 20K. The immune system stops *code* sprawl, not *scope* sprawl — the co-equal killer.

## Decisions verdict (D1–D8)
- **D1 build-own-engine → REVISE.** Fork/delegate first (pi-mono already IS the minimal engine); earn the loop later. *(Gabriel overrode my own hybrid recommendation here; the audit says the original instinct was right.)*
- **D2 fully-OSS + flat sub → REVERSE to open-core.** The kill-shot. Engine+verify OSS as funnel; gate the commercial layer (team proof history, SSO/audit, managed runners).
- **D3 verify-by-reproduction wedge → KEEP, narrow the claim.** Drop "emptiest lane / #1 benchmark lever / nobody verifies" (false). Surviving claim: **non-bypassable, separate-trust-boundary, full-suite reproduction as the default contract that never trusts the agent's self-report.** A contract/UX moat, not an empty lane.
- **D4 one-product casual+pro → REVISE, anchor now on the burned senior engineer.** Casual + local-daemon is a genuine contradiction.
- **D5 hybrid auth → KEEP architecture, DEMOTE the Claude path.**
- **D6 decide-ICP-at-launch → REVERSE, decide now** (it shapes onboarding, verbs, hero artifact, narrative).
- **D7 day-1 native iOS → REVISE to PWA-first** (App Store 4.2.7 requires LAN; our value prop is remote → likely rejection).
- **D8 resist-narrowing → REVISE.** Core *can* serve four goals (keep); v1 *launches* all four (cut).

## The wedge that actually survives (narrow, real, defensible)
The **four-way intersection**: own-engine + **non-bypassable full-suite reproduction proof as the mandatory contract** + self-hosted-cross-device + key-free. No single product does all four. Two phrases are ours alone: **"verified winner, not just compared winner"** and **"verification streamed to your phone."** The moat is **"incumbents won't"** (conflict of interest — a model lab won't neutrally route to a competitor and crown it the verified winner), not "competitors can't."

## Fabricated / stale facts to STOP citing (credibility landmines)
- **"ForgeCode 58%→82% Terminal-Bench via harness alone" = FABRICATED/CONFLATED** (and ForgeCode was caught loading answer-key AGENTS.md). Replace with **LangChain GPT-5.2-Codex 52.8%→66.5% (+13.7pp, contamination-free).**
- **R4P "72% / 50×"** is a *trained RL model* needing the Arena, not a cheap prompt; treat the critic as a cost-filter that still requires execution.
- **CodeMonkeys "15pts"** = cost, not points (real ~9pt/3pt).
- **20K-line / 1.6%-AI** = principle sound, but 1.6% is from a 512K corpus; 20K = the spine only (verify/sandbox/loop-control are additive).
- Soften "agents fabricate execution traces" to the citable "self-generated tests are unreliable / false-green is common."

## Serious risks to design around
proof-bundle degrades to `unverified` on the majority of real tasks (~68% repos have no tests — make `unverified` a loud first-class state + a graded evidence ladder lint→typecheck→build→smoke-run) · flaky tests manufacture false proofs (re-run 3–5×, stamp `flaky-suspected`) · cold-repo reproduction latency on a home daemon (persistent per-project sandbox, not fresh-per-task) · permission engine is research-grade (ship **no auto-run** in v1; OS sandbox is the boundary, AST advisory) · "code never leaves host" is FALSE on Cloudflare TLS-edge (only Tailscale-WireGuard honors it — reframe honestly, default privacy ICP to Tailscale) · Bun streaming-daemon memory leak confirmed (make the always-on process a **Node** target; 72h soak before committing) · "$0 except $99" → true floor ~$109/yr (domain for a stable named tunnel; quick-tunnels are ephemeral + no SSE).

## What's genuinely solid (survived the attack)
The anti-god-file immune system (best, most original — make it branch-protection required checks) · the forensically-exact wotann post-mortem · the minimal-core shape (but **fork** pi-mono, don't rebuild) · the narrow verify wedge · the two unique phrases · the conflict-of-interest moat · the provider seam + frontier-first-by-architecture.

## The 1-week kill-shot gauntlet (run BEFORE any build; each can kill the project cheaply)
1. **(2 days) Monetization smoke test** — landing page for the *paid* open-core tier → 200 senior-eng visitors → count credible "I'd pay." Gates everything.
2. **(4 hours) Install goose + Happy + GitHub Agent HQ + deer-flow, run one real task through each** — see our "uncopyable" position used against us.
3. **(1 day, on/after Jun 15) Billing probe** — confirm `claude -p` bills metered; test whether interactive-CLI-driven-programmatically stays on subscription. Decides if Claude is a headline or a removable adapter.
4. **(2 days) The "hard repo" proof demo** — on a real multi-dependency repo, produce a failing→passing hash-chained proof bundle in a clean sandbox, then show goose/deer-flow saying "done" on a task our gate catches as broken. **If we can't reliably produce this, the wedge is theater and we stop.**
5. **(2 days) Bun daemon soak + bottom-up week-by-week v1 scope estimate for one person.**

## The REAL MVP-of-the-MVP (after the gauntlet passes)
A thin layer over a **delegated** engine (fork pi-mono OR drive `codex`/`claude` interactive) that takes one task on one existing-test-bearing repo, runs the change in a clean isolated sandbox, and emits a **non-bypassable, hash-chained `{failing→passing test, diff, logs, cost}` proof bundle**, in **one CLI client**, for the **burned-senior-engineer** ICP. **No own-engine, no web board, no iOS, no relay, no 5-provider hybrid-auth, no auto-run, no casual mode.** Ship to 10 senior engineers; watch them catch a fabricated "done." *Then* earn the engine, add verification-streamed-to-phone, and build the open-core paid layer.
