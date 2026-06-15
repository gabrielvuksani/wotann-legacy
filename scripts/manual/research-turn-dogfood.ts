/**
 * dogfood:research - a self-proving harness for the research / second-brain turn,
 * the lead job. A real research ask should ground in what Wotann already knows about
 * you (durable memory), fan out to several read-only specialist perspectives, and
 * synthesize one grounded recommendation - all with a receipt.
 *
 * This drives that exact pipeline through the real runtime: it seeds a little
 * durable memory, asks a genuine decision question, and proves the turn
 *   - grounds in memory (the seeded facts reach the model's system prompt),
 *   - fans out to 3 parallel read-only subagents (ask_subagents) and gets each back,
 *   - synthesizes a final recommendation, with the whole thing logged as a receipt.
 *
 * Deterministic: no provider credentials, no network. A content-routing scripted
 * brain answers each request by what was asked (so the parallel subagents stay
 * deterministic), which means the perspectives and synthesis are the plumbing's
 * output, not a judgement of a live model's research. Live research quality is a
 * separate provider/device proof; this proves the research machinery.
 *
 * Run:  bun run dogfood:research
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ModelResponse } from "../../src/core/types";
import { buildServices, loadConfig } from "../../src/index";
import type { CompletionRequest, ModelProvider } from "../../src/providers/types";
import { dispatch } from "../../src/rpc/dispatch";
import { createTurnHub } from "../../src/rpc/turns";
import { readEvents } from "../../src/sessions/store";

const RESEARCH_TASK = "Should we move our peer-to-peer transport off iroh? Give a grounded recommendation.";

const AGENTS = [
  { name: "Reliability", focus: "the reliability and NAT-traversal track record of iroh in production" },
  { name: "Maintenance", focus: "the maintenance cost of the iroh dependency and its C-linking constraints on iOS" },
  { name: "Alternatives", focus: "credible alternatives to iroh for end-to-end P2P and their migration cost" },
];

const SYNTHESIS =
  "Recommendation: keep iroh for now. Reliability reports its hole-punching is solid; the maintenance cost is " +
  "real (the aws-lc-rs C link is why reqwest is cfg-gated off iOS) but bounded; and no alternative clears the " +
  "bar without a costly migration. Revisit only if iOS link friction recurs. (Grounded in your note that the " +
  "transport already lives in crates/wotann-net.)";

function perspectiveFor(focus: string): string {
  const f = focus.toLowerCase();
  if (f.includes("reliability") || f.includes("nat")) {
    return "Findings: iroh's QUIC hole-punching is battle-tested; relay fallback covers hard NATs.\nRisks: relay availability is a dependency.\nRecommendation: reliability is not a reason to switch.";
  }
  if (f.includes("maintenance") || f.includes("c-link") || f.includes("ios")) {
    return "Findings: the dep tree is heavy (tokio, aws-lc-rs); the C link forces reqwest to be cfg-gated off iOS.\nRisks: future iOS toolchain churn.\nRecommendation: manageable, not a forcing function to leave.";
  }
  if (f.includes("alternative") || f.includes("migration")) {
    return "Findings: libp2p and raw WebRTC are the credible alternatives.\nRisks: both are multi-week migrations with their own footguns.\nRecommendation: no alternative is worth the switch today.";
  }
  return "Findings: insufficient evidence for this focus.\nRisks: unknown.\nRecommendation: gather more before deciding.";
}

// A scripted brain that routes by request content, so the parallel subagents stay
// deterministic. Records every request so we can prove memory reached the model.
interface RecordingProvider extends ModelProvider {
  readonly calls: readonly CompletionRequest[];
}

function researchBrain(): RecordingProvider {
  const calls: CompletionRequest[] = [];
  let mainCall = 0;
  return {
    id: "research-scripted",
    calls,
    async complete(request: CompletionRequest): Promise<ModelResponse> {
      calls.push(request);
      const system = request.messages.find((m) => m.role === "system")?.content ?? "";
      const lastUser = [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
      if (system.includes("read-only Wotann specialist subagent")) {
        const focus = (lastUser.split("Your assigned focus:")[1] ?? lastUser).split("\n\n")[0]?.trim() ?? "";
        return { content: perspectiveFor(focus), toolCalls: [] };
      }
      mainCall += 1;
      if (mainCall === 1) {
        return { content: "", toolCalls: [{ id: "s1", name: "ask_subagents", arguments: { task: RESEARCH_TASK, agents: AGENTS } }] };
      }
      return { content: SYNTHESIS, toolCalls: [] };
    },
  };
}

interface Check {
  readonly label: string;
  readonly detail: string;
  readonly ok: boolean;
}

async function main(): Promise<void> {
  const ws = await mkdtemp(join(tmpdir(), "wotann-research-dogfood-"));
  const config = loadConfig(
    { AGENT_WORKSPACE: ws, AGENT_HOME: join(ws, ".agent"), AGENT_CODEX_AUTH: "/nonexistent/codex.json" },
    ws,
  );
  const brain = researchBrain();
  const services = buildServices({ config, providerOverride: brain });
  const turns = createTurnHub();
  const checks: Check[] = [];

  try {
    // Seed a little second brain so the research turn has something to ground in.
    services.memory?.remember({ kind: "fact", text: "Your peer-to-peer transport uses iroh and lives in crates/wotann-net.", source: "seed" });
    services.memory?.remember({ kind: "episode", text: "You kept Bun after the daemon soak proved there was no leak.", source: "seed" });

    const sessionId = "research-1";
    const reply = await new Promise<string>((resolve) => {
      turns.subscribe(sessionId, {
        send: (event: string, data?: unknown) => { if (event === "done") resolve(((data as { reply?: string })?.reply) ?? ""); },
        close: () => {},
      });
      void dispatch({ id: 1, method: "chat.send", params: { sessionId, text: RESEARCH_TASK } }, { services, turns });
    });

    const events = await readEvents(services.sessionsDir, sessionId);
    // The tool_result event is keyed by call id, not name; the subagents_finished event carries the
    // count/okCount directly, so it is the clean signal that the fan-out actually ran and returned.
    const finished = events.find((e) => e.kind === "subagents_finished")?.data as { count?: number; okCount?: number } | undefined;
    const grounded = brain.calls.some((c) => (c.messages.find((m) => m.role === "system")?.content ?? "").toLowerCase().includes("iroh"));

    checks.push({
      label: "the turn grounded in durable memory",
      detail: grounded ? "the seeded iroh memory reached the model's system prompt" : "memory was NOT injected into the turn",
      ok: grounded,
    });
    checks.push({
      label: "it fanned out to parallel read-only subagents",
      detail: finished ? `ask_subagents fan-out: count=${finished.count}, okCount=${finished.okCount}` : "ask_subagents never ran",
      ok: finished?.count === 3 && finished?.okCount === 3,
    });
    checks.push({
      label: "it synthesized one grounded recommendation",
      detail: `reply: "${reply.slice(0, 90)}..."`,
      ok: reply.toLowerCase().includes("recommendation") && reply.toLowerCase().includes("iroh"),
    });
    checks.push({
      label: "the whole turn is on the receipt (audit trail)",
      detail: `${events.length} session events, incl. subagents_started=${events.some((e) => e.kind === "subagents_started")}`,
      ok: events.some((e) => e.kind === "subagents_started") && events.some((e) => e.kind === "tool_result"),
    });

    let allOk = true;
    for (const c of checks) {
      if (!c.ok) allOk = false;
      console.log(`\n[${c.ok ? "PASS" : "FAIL"}] ${c.label}`);
      console.log(`  ${c.detail}`);
    }
    console.log(`\nResearch question: ${RESEARCH_TASK}`);
    console.log(`Synthesized answer: ${reply}`);

    const passed = checks.filter((c) => c.ok).length;
    console.log("\n" + JSON.stringify({
      ok: allOk,
      checks: checks.length,
      passed,
      failed: checks.length - passed,
      note: "Content-routing scripted brain drives the real ground->fan-out->synthesize path; live research quality is a separate provider/device proof.",
    }, null, 2));

    if (!allOk) throw new Error(`${checks.length - passed} of ${checks.length} research checks failed.`);
  } finally {
    services.memory?.close();
    await rm(ws, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
