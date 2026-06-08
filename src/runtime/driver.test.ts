import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { runTurn } from "./driver";
import type { RuntimeServices } from "./services";
import { scriptedProvider } from "../providers/scripted";
import { ProviderAuthError } from "../providers/errors";
import type { ModelProvider } from "../providers/types";
import type { ModelResponse } from "../core/types";
import type { Json } from "../shared/json";
import { defaultRegistry, createRegistry, defineTool, defaultTools } from "../tools/index";
import { updateArtifact } from "../tools/builtins/artifact-update";
import { readEvents, appendEvent } from "../sessions/store";
import { openMemoryStore } from "../memory/store";
import { memoryTools } from "../memory/tools";
import { extractMemories } from "../memory/capture";
import { filesWrite } from "../tools/builtins/files-write";
import { composeSystemPrompt } from "./brain";
import { DEFAULT_PERSONA } from "../persona/defaults";
import { ACCESS_SET } from "../access/level";

function call(id: string, name: string, args: Json = {}): ModelResponse {
  return { content: "", toolCalls: [{ id, name, arguments: args }] };
}

describe("runtime/driver", () => {
  let dir: string; // sessions dir
  let ws: string; // workspace root

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-sess-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-ws-"));
    await writeFile(join(ws, "notes.md"), "buy milk", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function services(provider: ModelProvider, extra: Partial<RuntimeServices> = {}): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: ws,
      ...extra,
    };
  }

  test("ask_question pauses the turn, then feeds the user's answer back to the model", async () => {
    const provider = scriptedProvider([
      call("q1", "ask_question", { question: "Which city?", options: ["Lisbon", "Porto"] }),
      { content: "Great, I'll plan Porto.", toolCalls: [] },
    ]);
    let askedQuestion: string | undefined;
    let askedOptions: readonly string[] | undefined;
    const result = await runTurn(
      services(provider, {
        askUser: async (question, options) => {
          askedQuestion = question;
          askedOptions = options;
          return "Porto";
        },
      }),
      "turnQ",
      "Plan me a weekend trip.",
    );
    expect(result.ok).toBe(true);
    expect(askedQuestion).toBe("Which city?");
    expect(askedOptions).toEqual(["Lisbon", "Porto"]);
    expect(result.reply).toBe("Great, I'll plan Porto.");
    // the user's answer reached the model as the tool result it continued from
    const toolMsg = provider.calls[1]?.messages.find((m) => m.role === "tool");
    expect(JSON.stringify(toolMsg)).toContain("Porto");
  });

  test("ask_question reports honestly when there is no way to ask (e.g. the CLI, no askUser wired)", async () => {
    const provider = scriptedProvider([
      call("q1", "ask_question", { question: "Which city?" }),
      { content: "I could not ask, so here is my best guess.", toolCalls: [] },
    ]);
    const result = await runTurn(services(provider), "turnQ2", "Plan me a trip."); // no askUser
    expect(result.ok).toBe(true);
    const toolMsg = provider.calls[1]?.messages.find((m) => m.role === "tool");
    expect(JSON.stringify(toolMsg).toLowerCase()).toContain("cannot ask");
  });

  test("passes current-turn image inputs to the model without storing image bytes in the session log", async () => {
    const provider = scriptedProvider([{ content: "I can see it.", toolCalls: [] }]);
    const image = { imageUrl: "data:image/png;base64,abc", detail: "auto" as const };
    const result = await runTurn(services(provider), "turnImage", "What is in this image?", undefined, [image]);

    expect(result.ok).toBe(true);
    expect(provider.calls[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: "What is in this image?",
      images: [image],
    });
    const events = await readEvents(dir, "turnImage");
    expect(events[0]?.data).toEqual({ text: "What is in this image?", imageCount: 1 });
    expect(JSON.stringify(events)).not.toContain("data:image/png;base64");
  });

  test("drives a full find-and-summarize turn, running real tools and logging every step", async () => {
    const provider = scriptedProvider([
      call("c1", "files_search", { query: "notes" }),
      call("c2", "files_read", { path: "notes.md" }),
      { content: "Your notes say: buy milk.", toolCalls: [] },
    ]);

    const result = await runTurn(services(provider), "turn1", "Summarize my notes.");
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("Your notes say: buy milk.");

    // the driver fed real tool results back to the model
    expect(provider.calls.length).toBe(3);
    expect(provider.calls[1]?.messages.some((m) => m.role === "tool")).toBe(true);
    expect(provider.calls[2]?.messages.filter((m) => m.role === "tool").length).toBe(2);

    // the session log is the full audit trail, in order
    const events = await readEvents(dir, "turn1");
    expect(events.map((e) => e.kind)).toEqual([
      "user_message",
      "model_response",
      "tool_call",
      "tool_result",
      "model_response",
      "tool_call",
      "tool_result",
      "model_response",
      "assistant_message",
    ]);

    // the read tool actually read the file from disk
    const readResult = events.find(
      (e) => e.kind === "tool_result" && typeof e.data === "object" && e.data !== null &&
        "content" in e.data && (e.data as { content?: unknown }).content === "buy milk",
    );
    expect(readResult).toBeDefined();
  });

  test("emits the user_message frame with its durable log seq (so the client can fork/edit the live message)", async () => {
    const frames: Array<{ kind: string; data: Json }> = [];
    const provider = scriptedProvider([{ content: "Hi.", toolCalls: [] }]);
    await runTurn(
      services(provider, { onEvent: (kind, data) => frames.push({ kind, data }) }),
      "turnSeq",
      "Hello there.",
    );
    const userFrame = frames.find((f) => f.kind === "user_message");
    expect(userFrame).toBeDefined();
    const payload = userFrame!.data as { text?: unknown; seq?: unknown };
    expect(payload.text).toBe("Hello there.");
    // The seq is the event's own log seq (1 = the first event of a fresh session) - exactly what
    // forkBeforeUserMessage(userSeq) matches on, so the client can act on the live message immediately.
    expect(payload.seq).toBe(1);
    // The durable log event carries the same seq, so the seq the client learns truly identifies it.
    const events = await readEvents(dir, "turnSeq");
    expect(events.find((e) => e.kind === "user_message")?.seq).toBe(1);
  });

  test("a later turn in the same session sees the earlier turns (conversation memory)", async () => {
    // Turn one: ask and answer. The exchange lands in the session log.
    await runTurn(services(scriptedProvider([{ content: "The title is Wikipedia.", toolCalls: [] }])), "convo", "Go to wikipedia and read the title");

    // Turn two in the same session: the model must receive turn one, so "the same" has a referent.
    const turn2 = scriptedProvider([{ content: "The title is GitHub.", toolCalls: [] }]);
    await runTurn(services(turn2), "convo", "Now do the same for github.com");

    const msgs = turn2.calls[0]?.messages ?? [];
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[0]?.content).toContain("wikipedia");
    expect(msgs[1]?.content).toBe("The title is Wikipedia.");
    expect(msgs[2]?.content).toContain("github.com");
  });

  test("the replayed history sits after the system prompt, before the new message", async () => {
    await runTurn(services(scriptedProvider([{ content: "Hi.", toolCalls: [] }]), { systemPrompt: "You are Wotann." }), "convo2", "first");
    const turn2 = scriptedProvider([{ content: "Again.", toolCalls: [] }]);
    await runTurn(services(turn2, { systemPrompt: "You are Wotann." }), "convo2", "second");
    const roles = (turn2.calls[0]?.messages ?? []).map((m) => m.role);
    expect(roles).toEqual(["system", "user", "assistant", "user"]);
  });

  test("revises the open artifact: offers update_artifact, shows the document, persists the rewrite", async () => {
    let savedContent: string | undefined;
    const registry = createRegistry([...defaultTools(), updateArtifact]);
    const provider = scriptedProvider([
      call("c1", "update_artifact", { content: "Hi Marcus, warm regards..." }),
      { content: "I made it warmer.", toolCalls: [] },
    ]);
    const result = await runTurn(
      services(provider, {
        registry,
        loadArtifact: async (id) =>
          id === "art-1" ? { title: "Landlord email", content: "Hi Marcus, fix the heat." } : null,
        saveArtifact: async (_id, content) => {
          savedContent = content;
          return { id: "art-1", title: "Landlord email", versionCount: 1 };
        },
      }),
      "rev1",
      "make it warmer",
      "art-1",
    );
    expect(result.ok).toBe(true);
    // the open document was shown to the model, with the revise instruction
    const sys = provider.calls[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(sys).toContain("Hi Marcus, fix the heat.");
    expect(sys).toContain("update_artifact");
    // update_artifact was offered as a tool this turn
    expect((provider.calls[0]?.tools ?? []).map((t) => t.name)).toContain("update_artifact");
    // the agent's rewrite was persisted through saveArtifact (which records a version)
    expect(savedContent).toBe("Hi Marcus, warm regards...");
  });

  test("does not offer update_artifact when no document is open", async () => {
    const registry = createRegistry([...defaultTools(), updateArtifact]);
    const provider = scriptedProvider([{ content: "ok", toolCalls: [] }]);
    await runTurn(
      services(provider, { registry, loadArtifact: async () => null, saveArtifact: async () => null }),
      "rev2",
      "hello",
    );
    expect((provider.calls[0]?.tools ?? []).map((t) => t.name)).not.toContain("update_artifact");
  });

  test("a chat assigned to a project composes the project's instructions into the system prompt", async () => {
    // the event session.assign writes: this chat belongs to project p1
    await appendEvent(dir, "turnProj", { kind: "project_assigned", data: { projectId: "p1" } });
    const provider = scriptedProvider([{ content: "On it.", toolCalls: [] }]);
    const svc = services(provider, {
      systemPrompt: "You are Wotann.",
      projectInstructionsFor: (id) =>
        id === "p1"
          ? 'You are helping with the user\'s project "Lisbon trip". How they want you to help here:\nPrefer quiet neighborhoods.'
          : undefined,
    });
    await runTurn(svc, "turnProj", "find a hotel");
    const sys = provider.calls[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(sys).toContain("You are Wotann."); // base prompt preserved
    expect(sys).toContain("Lisbon trip"); // project context appended
    expect(sys).toContain("Prefer quiet neighborhoods.");
  });

  test("a code project (folder set) roots the file tools at that folder, not the workspace", async () => {
    const proj = await mkdtemp(join(tmpdir(), "agentic-proj-"));
    await appendEvent(dir, "turnCode", { kind: "project_assigned", data: { projectId: "code1" } });
    const provider = scriptedProvider([
      call("c1", "files_write", { path: "made.txt", content: "in the project" }),
      { content: "Wrote it.", toolCalls: [] },
    ]);
    await runTurn(
      services(provider, {
        approve: () => true,
        projectFolderFor: (id) => (id === "code1" ? proj : null),
      }),
      "turnCode",
      "create made.txt",
    );
    expect(await readFile(join(proj, "made.txt"), "utf8")).toBe("in the project"); // rooted at the project folder
    await expect(readFile(join(ws, "made.txt"), "utf8")).rejects.toThrow(); // and NOT in the workspace
    await rm(proj, { recursive: true, force: true });
  });

  test("honors a per-session model_set: the chosen model + effort reach the provider", async () => {
    await appendEvent(dir, "turnModel", { kind: "model_set", data: { model: "gpt-5.5-codex", effort: "high" } });
    let seen: { model?: string; effort?: string } = {};
    const provider: ModelProvider = {
      id: "capture",
      async complete(_request, opts) {
        seen = { model: opts?.model, effort: opts?.effort };
        return { content: "ok", toolCalls: [] };
      },
    };
    await runTurn(services(provider), "turnModel", "hi");
    expect(seen.model).toBe("gpt-5.5-codex");
    expect(seen.effort).toBe("high");
  });

  test("with no model_set, no model override is sent but effort defaults to low", async () => {
    let seen: { model?: string; effort?: string } = { model: "unset" };
    const provider: ModelProvider = {
      id: "capture2",
      async complete(_request, opts) {
        seen = { model: opts?.model, effort: opts?.effort };
        return { content: "ok", toolCalls: [] };
      },
    };
    await runTurn(services(provider), "turnNoModel", "hi");
    expect(seen.model).toBeUndefined(); // the provider uses its configured default model (gpt-5.5)
    expect(seen.effort).toBe("low"); // the out-of-the-box reasoning default
  });

  test("a loose chat (no project) composes no project block and never asks for one", async () => {
    const provider = scriptedProvider([{ content: "Hi.", toolCalls: [] }]);
    let asked = false;
    const svc = services(provider, {
      systemPrompt: "You are Wotann.",
      projectInstructionsFor: () => {
        asked = true;
        return "SHOULD NOT APPEAR";
      },
    });
    await runTurn(svc, "turnLoose", "hello");
    const sys = provider.calls[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(sys).toBe("You are Wotann.");
    expect(asked).toBe(false); // no projectId in the log -> the resolver is never consulted
  });

  test("a read-only conversation is offered only safe tools and told it is read-only", async () => {
    await appendEvent(dir, "turnReadTools", { kind: ACCESS_SET, data: { level: "read" } });
    const peek = defineTool({
      name: "peek",
      description: "look at something",
      risk: "safe",
      schema: z.object({}),
      async run() {
        return { ok: true, content: "ok" };
      },
    });
    const provider = scriptedProvider([{ content: "Looked.", toolCalls: [] }]);
    const svc = services(provider, { registry: createRegistry([peek, filesWrite]), systemPrompt: "Base." });
    await runTurn(svc, "turnReadTools", "look something up");
    const toolNames = (provider.calls[0]?.tools ?? []).map((t) => t.name);
    expect(toolNames).toContain("peek"); // safe tool stays
    expect(toolNames).not.toContain("files_write"); // caution tool filtered out of the read-only toolset
    const sys = provider.calls[0]?.messages.find((m) => m.role === "system")?.content ?? "";
    expect(sys).toContain("read-only");
  });

  test("a full-access conversation auto-approves an in-sandbox write without prompting", async () => {
    await appendEvent(dir, "turnFull", { kind: ACCESS_SET, data: { level: "full" } });
    let consulted = false;
    const provider = scriptedProvider([
      call("c1", "files_write", { path: "auto.txt", content: "no prompt needed" }),
      { content: "Done.", toolCalls: [] },
    ]);
    const svc = services(provider, {
      registry: createRegistry([filesWrite]),
      approve: () => {
        consulted = true;
        return false; // would deny if it were ever asked
      },
    });
    const result = await runTurn(svc, "turnFull", "write it");
    expect(result.ok).toBe(true);
    expect(consulted).toBe(false); // full access never asked
    expect(await readFile(join(ws, "auto.txt"), "utf8")).toBe("no prompt needed");
  });

  test("a read-only conversation denies a write even if the model still attempts it", async () => {
    await appendEvent(dir, "turnReadDeny", { kind: ACCESS_SET, data: { level: "read" } });
    const provider = scriptedProvider([
      call("c1", "files_write", { path: "blocked.txt", content: "should not exist" }),
      { content: "I can't do that in read-only.", toolCalls: [] },
    ]);
    // The approver says yes, but read-only overrides it to a deny.
    const svc = services(provider, { registry: createRegistry([filesWrite]), approve: () => true });
    await runTurn(svc, "turnReadDeny", "write a file");
    let wrote = true;
    try {
      await readFile(join(ws, "blocked.txt"), "utf8");
    } catch {
      wrote = false;
    }
    expect(wrote).toBe(false);
    const approval = (await readEvents(dir, "turnReadDeny")).find((e) => e.kind === "approval");
    expect((approval?.data as { decision?: string })?.decision).toBe("deny");
  });

  test("an immediate final answer responds without running tools", async () => {
    const provider = scriptedProvider([{ content: "Hi! How can I help?", toolCalls: [] }]);
    const result = await runTurn(services(provider), "turn2", "hello");
    expect(result.reply).toBe("Hi! How can I help?");
    const kinds = (await readEvents(dir, "turn2")).map((e) => e.kind);
    expect(kinds).toEqual(["user_message", "model_response", "assistant_message"]);
  });

  test("a tool failure is surfaced to the model, not hidden", async () => {
    const provider = scriptedProvider([
      call("c1", "files_read", { path: "../../../etc/passwd" }),
      { content: "Sorry, I couldn't read that file.", toolCalls: [] },
    ]);
    const result = await runTurn(services(provider), "turn3", "read passwd");
    expect(result.reply).toContain("couldn't read");

    // the failure was logged and fed back to the model as a tool message
    const events = await readEvents(dir, "turn3");
    const failed = events.find((e) => e.kind === "tool_result");
    expect((failed?.data as { ok?: boolean })?.ok).toBe(false);
    const toolMsg = provider.calls[1]?.messages.find((m) => m.role === "tool");
    expect(toolMsg && "ok" in toolMsg ? toolMsg.ok : true).toBe(false);
  });

  test("a non-safe tool is blocked by default (consent required)", async () => {
    let ran = false;
    const danger = defineTool({
      name: "danger",
      description: "does something irreversible",
      risk: "destructive",
      schema: z.object({}),
      async run() {
        ran = true;
        return { ok: true, content: "did it" };
      },
    });
    const provider = scriptedProvider([
      call("c1", "danger"),
      { content: "Understood, I won't.", toolCalls: [] },
    ]);
    const result = await runTurn(
      services(provider, { registry: createRegistry([danger]) }),
      "turn4",
      "do the dangerous thing",
    );
    expect(result.reply).toContain("won't");
    expect(ran).toBe(false);
    const approval = (await readEvents(dir, "turn4")).find((e) => e.kind === "approval");
    expect((approval?.data as { decision?: string })?.decision).toBe("deny");
  });

  test("a non-safe tool runs once approval is granted", async () => {
    let ran = false;
    const danger = defineTool({
      name: "danger",
      description: "does something irreversible",
      risk: "destructive",
      schema: z.object({}),
      async run() {
        ran = true;
        return { ok: true, content: "did it" };
      },
    });
    const provider = scriptedProvider([call("c1", "danger"), { content: "Done.", toolCalls: [] }]);
    const result = await runTurn(
      services(provider, { registry: createRegistry([danger]), approve: () => true }),
      "turn5",
      "go",
    );
    expect(result.reply).toBe("Done.");
    expect(ran).toBe(true);
  });

  test("a model error ends the turn honestly", async () => {
    const provider: ModelProvider = {
      id: "boom",
      async complete() {
        throw new Error("network down");
      },
    };
    const result = await runTurn(services(provider), "turn6", "hi");
    expect(result.ok).toBe(false);
    expect(result.reply).toContain("network down");
    const err = (await readEvents(dir, "turn6")).find((e) => e.kind === "error");
    expect(err).toBeDefined();
  });

  test("the step cap stops a runaway loop instead of hanging", async () => {
    let n = 0;
    const looper: ModelProvider = {
      id: "loop",
      async complete() {
        n += 1;
        return { content: "", toolCalls: [{ id: `c${n}`, name: "files_search", arguments: { query: "x" } }] };
      },
    };
    const result = await runTurn(services(looper, { maxModelCalls: 3 }), "turn7", "loop forever");
    expect(result.ok).toBe(false);
    expect(result.reply).toMatch(/model calls/);
  });

  test("onEvent streams each logged step as it happens (for live progress)", async () => {
    const provider = scriptedProvider([{ content: "hi", toolCalls: [] }]);
    const kinds: string[] = [];
    const svc = services(provider, { onEvent: (k) => kinds.push(k) });
    await runTurn(svc, "turnE", "hello");
    expect(kinds).toEqual(["user_message", "model_response", "assistant_message"]);
  });

  test("the driver forwards onDelta to the provider for live answer streaming", async () => {
    const provider: ModelProvider = {
      id: "streamer",
      async complete(_request, opts) {
        opts?.onDelta?.("hi ");
        opts?.onDelta?.("there");
        return { content: "hi there", toolCalls: [] };
      },
    };
    const deltas: string[] = [];
    const svc = services(provider, { onDelta: (t) => deltas.push(t) });
    const result = await runTurn(svc, "turnD", "x");
    expect(deltas).toEqual(["hi ", "there"]);
    expect(result.reply).toBe("hi there");
  });

  test("a provider auth error is tagged errorKind=auth so the client can re-login", async () => {
    const provider: ModelProvider = {
      id: "revoked",
      async complete() {
        throw new ProviderAuthError("token revoked - run codex login");
      },
    };
    const result = await runTurn(services(provider), "turnAuth", "hi");
    expect(result.ok).toBe(false);
    expect(result.errorKind).toBe("auth");
  });

  test("composeSystemPrompt seeds the system message with memory recalled for this turn", async () => {
    const memory = openMemoryStore(join(dir, "mem-seed.db"));
    try {
      memory.remember({ kind: "profile", text: "Your name is Gabriel", source: "seed" });
      const provider = scriptedProvider([{ content: "Hi Gabriel!", toolCalls: [] }]);
      const svc = services(provider, {
        composeSystemPrompt: composeSystemPrompt(DEFAULT_PERSONA, "operational rules", memory),
        memory,
      });
      await runTurn(svc, "turnSeed", "hello");
      expect(provider.calls[0]?.messages[0]?.role).toBe("system");
      expect(provider.calls[0]?.messages[0]?.content ?? "").toContain("Your name is Gabriel");
      const recalled = (await readEvents(dir, "turnSeed")).find((event) => event.kind === "memory_recalled");
      expect(recalled?.data).toMatchObject({
        profileCount: 1,
        relevantCount: 0,
        totalCount: 1,
        memories: [{ kind: "profile", text: "Your name is Gabriel" }],
      });
    } finally {
      memory.close();
    }
  });

  test("a memory tool writes through the store wired in services (ctx.memory)", async () => {
    const memory = openMemoryStore(join(dir, "mem-write.db"));
    try {
      const provider = scriptedProvider([
        call("c1", "remember", { text: "You like espresso", kind: "preference" }),
        { content: "Noted.", toolCalls: [] },
      ]);
      const svc = services(provider, { registry: createRegistry(memoryTools()), memory });
      const result = await runTurn(svc, "turnWrite", "remember I like espresso");
      expect(result.ok).toBe(true);
      expect(memory.search("espresso").length).toBe(1); // the tool actually persisted it
    } finally {
      memory.close();
    }
  });

  test("a memory tool cannot write when memory learning is off", async () => {
    const memory = openMemoryStore(join(dir, "mem-write-off.db"));
    try {
      const provider = scriptedProvider([
        call("c1", "remember", { text: "You like espresso", kind: "preference" }),
        { content: "I could not save it.", toolCalls: [] },
      ]);
      const svc = services(provider, {
        registry: createRegistry(memoryTools()),
        memory,
        memoryPrivacy: () => ({ storage: "local_plaintext", sync: "off", learning: "off", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] }),
      });
      const result = await runTurn(svc, "turnWriteOff", "remember I like espresso");
      expect(result.ok).toBe(true);
      expect(memory.search("espresso").length).toBe(0);
      const toolResult = (await readEvents(dir, "turnWriteOff")).find((e) => e.kind === "tool_result");
      expect(JSON.stringify(toolResult?.data)).toContain("memory_learning_off");
    } finally {
      memory.close();
    }
  });

  test("auto-capture saves an explicit 'remember ...' at turn's end even if the model doesn't", async () => {
    const memory = openMemoryStore(join(dir, "mem-capture.db"));
    try {
      const provider = scriptedProvider([{ content: "Sure.", toolCalls: [] }]); // no remember tool call
      const kinds: string[] = [];
      const svc = services(provider, { memory, captureMemory: extractMemories, onEvent: (k) => kinds.push(k) });
      await runTurn(svc, "turnCapture", "Please remember that my anniversary is June 10");
      expect(memory.search("anniversary").length).toBe(1); // backstop caught it
      expect(kinds).toContain("memory_captured"); // and it was logged, not silent
    } finally {
      memory.close();
    }
  });

  test("proactive memory extraction saves useful facts from an ordinary completed turn", async () => {
    const memory = openMemoryStore(join(dir, "mem-proactive.db"));
    try {
      const kinds: string[] = [];
      const svc = services(scriptedProvider([{ content: "I'll remember that preference.", toolCalls: [] }]), {
        memory,
        extractMemory: async ({ userText, assistantText }) => {
          expect(userText).toBe("For flights, I prefer window seats in the morning.");
          expect(assistantText).toBe("I'll remember that preference.");
          return [{ kind: "preference", text: "You prefer window seats on morning flights" }];
        },
        onEvent: (k) => kinds.push(k),
      });
      await runTurn(svc, "turnProactiveMemory", "For flights, I prefer window seats in the morning.");
      expect(memory.search("window seats").map((m) => m.text)).toEqual(["You prefer window seats on morning flights"]);
      expect(kinds).toContain("memory_captured");
    } finally {
      memory.close();
    }
  });

  test("proactive memory extraction is not even called when memory learning is off", async () => {
    const memory = openMemoryStore(join(dir, "mem-proactive-off.db"));
    try {
      let called = false;
      const provider = scriptedProvider([{ content: "Okay.", toolCalls: [] }]);
      const svc = services(provider, {
        memory,
        memoryPrivacy: () => ({ storage: "local_plaintext", sync: "off", learning: "off", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] }),
        extractMemory: async () => (called = true, [{ kind: "preference", text: "You prefer window seats" }]),
      });
      await runTurn(svc, "turnProactiveMemoryOff", "I prefer window seats.");
      expect(called).toBe(false);
      expect(memory.search("window seats")).toEqual([]);
    } finally {
      memory.close();
    }
  });

  test("a proactive extraction failure does not fail the completed user turn", async () => {
    const memory = openMemoryStore(join(dir, "mem-proactive-fail.db"));
    try {
      const provider = scriptedProvider([{ content: "Done.", toolCalls: [] }]);
      const result = await runTurn(
        services(provider, { memory, extractMemory: async () => { throw new Error("extractor unavailable"); } }),
        "turnProactiveMemoryFail",
        "I prefer window seats.",
      );
      expect(result.ok).toBe(true);
      expect(result.reply).toBe("Done.");
      expect(memory.search("window seats")).toEqual([]);
    } finally {
      memory.close();
    }
  });

  test("auto-capture does not save when memory learning is off", async () => {
    const memory = openMemoryStore(join(dir, "mem-capture-off.db"));
    try {
      const provider = scriptedProvider([{ content: "Sure.", toolCalls: [] }]);
      const kinds: string[] = [];
      const svc = services(provider, {
        memory,
        captureMemory: extractMemories,
        memoryPrivacy: () => ({ storage: "local_plaintext", sync: "off", learning: "off", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] }),
        onEvent: (k) => kinds.push(k),
      });
      await runTurn(svc, "turnCaptureOff", "Please remember that my anniversary is June 10");
      expect(memory.search("anniversary").length).toBe(0);
      expect(kinds).not.toContain("memory_captured");
    } finally {
      memory.close();
    }
  });

  test("an APPROVED files_write actually writes to disk, gated by the approval step", async () => {
    const provider = scriptedProvider([
      call("c1", "files_write", { path: "out.txt", content: "hello from the agent" }),
      { content: "Done - I wrote it.", toolCalls: [] },
    ]);
    const svc = services(provider, { registry: createRegistry([filesWrite]), approve: () => true });
    const result = await runTurn(svc, "turnWriteOk", "write a file");
    expect(result.ok).toBe(true);
    expect(await readFile(join(ws, "out.txt"), "utf8")).toBe("hello from the agent");
    const approval = (await readEvents(dir, "turnWriteOk")).find((e) => e.kind === "approval");
    expect((approval?.data as { decision?: string })?.decision).toBe("approve");
  });

  test("a DENIED files_write never touches the disk", async () => {
    const provider = scriptedProvider([
      call("c1", "files_write", { path: "nope.txt", content: "should not exist" }),
      { content: "Okay, I won't.", toolCalls: [] },
    ]);
    const svc = services(provider, { registry: createRegistry([filesWrite]), approve: () => false });
    await runTurn(svc, "turnWriteDeny", "write a file");
    let wrote = true;
    try {
      await readFile(join(ws, "nope.txt"), "utf8");
    } catch {
      wrote = false;
    }
    expect(wrote).toBe(false); // default-deny meant nothing was written
  });

  test("a transient 503 is retried until it succeeds", async () => {
    let calls = 0;
    const flaky: ModelProvider = {
      id: "flaky",
      async complete() {
        calls += 1;
        if (calls < 2) throw new Error("subscription request failed: 503 Service Unavailable");
        return { content: "finally through!", toolCalls: [] };
      },
    };
    const kinds: string[] = [];
    const result = await runTurn(services(flaky, { onEvent: (k) => kinds.push(k) }), "turnRetry", "hi");
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("finally through!");
    expect(calls).toBe(2); // one failure, one success
    expect(kinds.filter((k) => k === "retry").length).toBe(1);
  });

  test("a non-retryable client error fails immediately without retrying", async () => {
    let calls = 0;
    const bad: ModelProvider = {
      id: "bad",
      async complete() {
        calls += 1;
        throw new Error("400 Bad Request: unknown model");
      },
    };
    const result = await runTurn(services(bad), "turn400", "hi");
    expect(result.ok).toBe(false);
    expect(calls).toBe(1); // no wasted retries
  });

  test("with verify on, a second model checks the answer against what was actually done", async () => {
    const provider = scriptedProvider([
      call("c1", "files_search", { query: "notes" }),
      { content: "Found your notes.", toolCalls: [] },
      { content: "VERDICT: verified | CONFIDENCE: high | NOTE: the search ran and matched", toolCalls: [] },
    ]);
    const kinds: string[] = [];
    const svc = services(provider, { verify: true, onEvent: (k) => kinds.push(k) });
    const result = await runTurn(svc, "turnVerify", "find my notes");

    expect(result.verdict).toEqual({ verdict: "verified", confidence: "high", note: "the search ran and matched" });
    expect(kinds).toContain("verification");
    // a real extra model call that saw the actions taken AND the final answer
    expect(provider.calls.length).toBe(3);
    const vmsgs = provider.calls[2]?.messages ?? [];
    expect(vmsgs[0]?.role).toBe("system");
    const vuser = vmsgs[1]?.role === "user" ? vmsgs[1].content : "";
    expect(vuser).toContain("files_search");
    expect(vuser).toContain("Found your notes.");
    // and it was recorded in the audit log, not silent
    const ver = (await readEvents(dir, "turnVerify")).find((e) => e.kind === "verification");
    expect((ver?.data as { verdict?: string })?.verdict).toBe("verified");
  });

  test("verify is skipped on a turn that used no tools (nothing to check against)", async () => {
    const provider = scriptedProvider([{ content: "Hi!", toolCalls: [] }]);
    const result = await runTurn(services(provider, { verify: true }), "turnNoVerify", "hello");
    expect(result.verdict).toBeUndefined();
    expect(provider.calls.length).toBe(1); // no extra verify call
  });

  test("the kill switch (AbortSignal) halts the turn cleanly between steps", async () => {
    const provider = scriptedProvider([call("c1", "files_search", { query: "x" }), { content: "done", toolCalls: [] }]);
    const controller = new AbortController();
    controller.abort(); // already aborted -> the driver stops before doing anything
    const result = await runTurn(services(provider, { signal: controller.signal }), "turnStop", "go");
    expect(result.stopped).toBe(true);
    expect(result.ok).toBe(false);
    expect(provider.calls.length).toBe(0); // never even reached the model
    expect((await readEvents(dir, "turnStop")).map((e) => e.kind)).toContain("stopped");
  });

  test("an abort raised during the model call stops - it is not retried", async () => {
    const controller = new AbortController();
    let calls = 0;
    const abortive: ModelProvider = {
      id: "abortive",
      async complete() {
        calls += 1;
        controller.abort(); // the user hit Ctrl-C mid-call
        throw new Error("The operation was aborted");
      },
    };
    const result = await runTurn(services(abortive, { signal: controller.signal }), "turnStop2", "go");
    expect(result.stopped).toBe(true);
    expect(calls).toBe(1); // stopped, not retried
  });

  test("a verifier failure is reported as unverified, never a false 'verified'", async () => {
    let n = 0;
    const provider: ModelProvider = {
      id: "verify-boom",
      async complete() {
        n += 1;
        if (n === 1) return { content: "", toolCalls: [{ id: "c1", name: "files_search", arguments: { query: "x" } }] };
        if (n === 2) return { content: "Here you go.", toolCalls: [] };
        throw new Error("verifier offline"); // the verification call fails
      },
    };
    const result = await runTurn(services(provider, { verify: true }), "turnVerifyFail", "find x");
    expect(result.ok).toBe(true); // the turn still succeeds
    expect(result.verdict?.verdict).toBe("unverified"); // but we don't claim verification we didn't get
  });
});
