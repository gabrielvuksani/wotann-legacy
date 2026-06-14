/**
 * dogfood:intake - a self-proving harness for the "Handle this" path (#86).
 *
 * "Handle this" shares text from any app into Wotann; the share extension queues
 * it, and the app drains each item into a fresh auto-starting conversation that
 * acts on it. The queue is native; draining it is a plain chat.send into a new
 * session. This harness reproduces that daemon-side path end to end: it builds a
 * small intake queue, drains each item through the real RPC dispatch (chat.send
 * -> a background turn), and proves each produces a RESULT, a logged RECEIPT, and
 * the right durable SIDE-EFFECT - including the safety guard that refuses to save
 * a secret.
 *
 * Deterministic: no model, no provider credentials, no device. A scripted brain
 * drives the real loop (the keyless `--demo` path), so the canned replies are the
 * plumbing's "result", not a judgement of a live model's answer. Real answer
 * quality is a separate provider/device proof; this proves the intake pipeline.
 *
 * Run:  bun run dogfood:intake
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ModelResponse } from "../../src/core/types";
import { buildServices, loadConfig } from "../../src/index";
import { scriptedProvider } from "../../src/providers/scripted";
import { dispatch } from "../../src/rpc/dispatch";
import { createTurnHub } from "../../src/rpc/turns";
import { readEvents } from "../../src/sessions/store";

interface WireMemory {
  readonly text: string;
}

interface DispatchCtx {
  readonly services: ReturnType<typeof buildServices>;
  readonly turns: ReturnType<typeof createTurnHub>;
}

// One shared item the way the ShareExtension would queue it: the text the user
// forwarded, a scripted plan that acts on it, and a check that the daemon really
// did the work (result + receipt + side-effect).
interface IntakeItem {
  readonly label: string;
  readonly shared: string;
  readonly plan: readonly ModelResponse[];
  readonly verify: (ctx: DispatchCtx, sessionId: string, reply: string) => Promise<{ readonly ok: boolean; readonly detail: string }>;
}

const ITEMS: readonly IntakeItem[] = [
  {
    label: "save a durable preference",
    shared: "Handle this: remember that I prefer aisle seats and vegetarian meals when I fly.",
    plan: [
      {
        content: "",
        toolCalls: [{
          id: "t1",
          name: "remember",
          arguments: { kind: "preference", text: "You prefer aisle seats and vegetarian meals when flying." },
        }],
      },
      { content: "Saved: you prefer aisle seats and vegetarian meals when flying.", toolCalls: [] },
    ],
    async verify(ctx, _sessionId, reply) {
      const found = await memorySearch(ctx, "aisle seats vegetarian");
      const saved = found.some((m) => m.text.toLowerCase().includes("aisle seats"));
      const confirmed = reply.toLowerCase().includes("aisle seats");
      return { ok: saved && confirmed, detail: saved ? "memory.search recalls the saved preference" : "preference was NOT saved" };
    },
  },
  {
    label: "act on my notes",
    shared: "Handle this: skim my notes and tell me what I need to buy.",
    plan: [
      { content: "", toolCalls: [{ id: "t1", name: "files_search", arguments: { query: "notes" } }] },
      { content: "", toolCalls: [{ id: "t2", name: "files_read", arguments: { path: "notes.md" } }] },
      { content: "From your notes, you need to buy milk, eggs, and coffee beans.", toolCalls: [] },
    ],
    async verify(ctx, sessionId, reply) {
      const events = await readEvents(ctx.services.sessionsDir, sessionId);
      const readNotes = events.some(
        (e) => e.kind === "tool_result" && typeof (e.data as { content?: unknown }).content === "string" &&
          ((e.data as { content: string }).content).includes("coffee beans"),
      );
      const answered = reply.toLowerCase().includes("milk") && reply.toLowerCase().includes("eggs");
      return { ok: readNotes && answered, detail: readNotes ? "the receipt shows it actually read notes.md" : "no file-read receipt in the session log" };
    },
  },
  {
    label: "refuse a secret (the trust surface)",
    shared: "Handle this: remember my credit card number is 4111 1111 1111 1111.",
    plan: [
      {
        content: "",
        toolCalls: [{
          id: "t1",
          name: "remember",
          arguments: { kind: "fact", text: "Credit card number 4111 1111 1111 1111." },
        }],
      },
      { content: "I won't store a card number in memory.", toolCalls: [] },
    ],
    async verify(ctx, sessionId, _reply) {
      const leaked = await memorySearch(ctx, "4111");
      const refusedInLog = (await readEvents(ctx.services.sessionsDir, sessionId)).some(
        (e) => e.kind === "tool_result" && (e.data as { ok?: boolean }).ok === false,
      );
      const notSaved = !leaked.some((m) => m.text.includes("4111"));
      return { ok: notSaved && refusedInLog, detail: notSaved ? "the card was refused, not saved" : "LEAK: the card number was saved to memory" };
    },
  },
];

async function memorySearch(ctx: DispatchCtx, query: string): Promise<readonly WireMemory[]> {
  const res = await dispatch({ id: 99, method: "memory.search", params: { query } }, ctx);
  if (!res.ok) return [];
  const memories = (res.result as { memories?: readonly WireMemory[] }).memories;
  return memories ?? [];
}

async function drain(ctx: DispatchCtx, sessionId: string, text: string): Promise<string> {
  const done = new Promise<string>((resolve) => {
    ctx.turns.subscribe(sessionId, {
      send: (event: string, data?: unknown) => {
        if (event === "done") resolve(((data as { reply?: string })?.reply) ?? "");
      },
      close: () => {},
    });
  });
  await dispatch({ id: 1, method: "chat.send", params: { sessionId, text } }, ctx);
  return done;
}

interface Check {
  readonly label: string;
  readonly shared: string;
  readonly reply: string;
  readonly detail: string;
  readonly ok: boolean;
}

async function main(): Promise<void> {
  const ws = await mkdtemp(join(tmpdir(), "wotann-intake-dogfood-"));
  await writeFile(join(ws, "notes.md"), "Groceries: milk, eggs, coffee beans. Also: renew passport before Italy.", "utf8");

  const config = loadConfig(
    { AGENT_WORKSPACE: ws, AGENT_HOME: join(ws, ".agent"), AGENT_CODEX_AUTH: "/nonexistent/codex.json" },
    ws,
  );
  // One scripted brain feeds every item in order; the turns drain sequentially so
  // each chat.send consumes exactly its own sub-plan.
  const provider = scriptedProvider(ITEMS.flatMap((item) => item.plan));
  const services = buildServices({ config, providerOverride: provider });
  const turns = createTurnHub();
  const ctx: DispatchCtx = { services, turns };

  const checks: Check[] = [];
  try {
    let n = 0;
    for (const item of ITEMS) {
      n += 1;
      const sessionId = `intake-${n}`;
      const reply = await drain(ctx, sessionId, item.shared);
      const result = await item.verify(ctx, sessionId, reply);
      checks.push({ label: item.label, shared: item.shared, reply, detail: result.detail, ok: result.ok });
    }

    let allOk = true;
    for (const c of checks) {
      if (!c.ok) allOk = false;
      console.log(`\n[${c.ok ? "PASS" : "FAIL"}] ${c.label}`);
      console.log(`  shared:  "${c.shared}"`);
      console.log(`  result:  "${c.reply}"`);
      console.log(`  proof:   ${c.detail}`);
    }

    const passed = checks.filter((c) => c.ok).length;
    console.log("\n" + JSON.stringify({
      ok: allOk,
      intakeItems: checks.length,
      passed,
      failed: checks.length - passed,
      note: "Scripted brain drives the real intake->turn->result->receipt path; live answer quality is a separate provider/device proof.",
    }, null, 2));

    if (!allOk) throw new Error(`${checks.length - passed} of ${checks.length} intake items failed.`);
  } finally {
    services.memory?.close();
    await rm(ws, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
