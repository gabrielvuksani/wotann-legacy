import { test, expect, describe } from "bun:test";

import { reduce } from "./loop";
import { initialState } from "./state";
import type { AgentState } from "./state";
import type { AgentEvent } from "./events";
import type { ModelResponse, ToolCall, Risk } from "./types";

function toolCall(id: string, name: string, args: unknown = {}): ToolCall {
  return { id, name, arguments: args as ToolCall["arguments"] };
}

function modelResponse(content: string, toolCalls: ToolCall[] = []): ModelResponse {
  return { content, toolCalls };
}

function modelEvent(response: ModelResponse, risks: Record<string, Risk> = {}): AgentEvent {
  return { type: "model_response", response, risks };
}

describe("core/loop reducer", () => {
  test("a user message asks the model for the next step", () => {
    const { state, next } = reduce(initialState(), { type: "user_message", text: "hi" });
    expect(next.type).toBe("call_model");
    if (next.type !== "call_model") throw new Error("unreachable");
    expect(next.messages.at(-1)).toEqual({ role: "user", content: "hi" });
    expect(state.status).toBe("awaiting_model");
  });

  test("a user message can carry image inputs for the model", () => {
    const { next } = reduce(initialState(), {
      type: "user_message",
      text: "inspect this",
      images: [{ imageUrl: "data:image/png;base64,abc", detail: "auto" }],
    });
    expect(next.type).toBe("call_model");
    if (next.type !== "call_model") throw new Error("unreachable");
    expect(next.messages.at(-1)).toEqual({
      role: "user",
      content: "inspect this",
      images: [{ imageUrl: "data:image/png;base64,abc", detail: "auto" }],
    });
  });

  test("a model reply with no tool calls responds with its text and finishes", () => {
    const s1 = reduce(initialState(), { type: "user_message", text: "hi" }).state;
    const { state, next } = reduce(s1, modelEvent(modelResponse("Hello there.")));
    expect(next).toEqual({ type: "respond", text: "Hello there." });
    expect(state.status).toBe("done");
    expect(state.messages.at(-1)).toMatchObject({ role: "assistant", content: "Hello there." });
  });

  test("an empty final reply finishes without an empty response bubble", () => {
    const s1 = reduce(initialState(), { type: "user_message", text: "hi" }).state;
    const { state, next } = reduce(s1, modelEvent(modelResponse("   ")));
    expect(next.type).toBe("done");
    expect(state.status).toBe("done");
  });

  test("a SAFE tool call runs immediately, no approval", () => {
    const s1 = reduce(initialState(), { type: "user_message", text: "find X" }).state;
    const call = toolCall("c1", "files_search");
    const { state, next } = reduce(s1, modelEvent(modelResponse("", [call]), { c1: "safe" }));
    expect(next).toEqual({ type: "call_tool", call });
    expect(state.status).toBe("awaiting_tools");
  });

  test("a DESTRUCTIVE tool call pauses for approval", () => {
    const s1 = reduce(initialState(), { type: "user_message", text: "delete X" }).state;
    const call = toolCall("c1", "files.delete");
    const { state, next } = reduce(s1, modelEvent(modelResponse("", [call]), { c1: "destructive" }));
    expect(next).toEqual({ type: "await_approval", call, risk: "destructive" });
    expect(state.status).toBe("awaiting_approval");
  });

  test("a tool call with unknown risk fails safe: it requires approval", () => {
    const s1 = reduce(initialState(), { type: "user_message", text: "do X" }).state;
    const call = toolCall("c1", "mystery");
    const { next } = reduce(s1, modelEvent(modelResponse("", [call]) /* no risks map */));
    expect(next.type).toBe("await_approval");
    if (next.type !== "await_approval") throw new Error("unreachable");
    expect(next.risk).toBe("destructive");
  });

  test("after a tool result with nothing pending, the model is called with the result appended", () => {
    let s: AgentState = reduce(initialState(), { type: "user_message", text: "find X" }).state;
    const call = toolCall("c1", "files_search");
    s = reduce(s, modelEvent(modelResponse("", [call]), { c1: "safe" })).state;
    const { state, next } = reduce(s, {
      type: "tool_result",
      callId: "c1",
      toolName: "files_search",
      ok: true,
      content: "found: a.txt",
    });
    expect(next.type).toBe("call_model");
    expect(state.messages.at(-1)).toMatchObject({
      role: "tool",
      toolCallId: "c1",
      content: "found: a.txt",
      ok: true,
    });
  });

  test("two tool calls run one at a time, then the model is called", () => {
    let s = reduce(initialState(), { type: "user_message", text: "go" }).state;
    const c1 = toolCall("c1", "files_search");
    const c2 = toolCall("c2", "files_read");
    s = reduce(s, modelEvent(modelResponse("", [c1, c2]), { c1: "safe", c2: "safe" })).state;

    const t1 = reduce(s, { type: "tool_result", callId: "c1", toolName: "files_search", ok: true, content: "a.txt" });
    expect(t1.next).toEqual({ type: "call_tool", call: c2 }); // second call dispatched
    s = t1.state;

    const t2 = reduce(s, { type: "tool_result", callId: "c2", toolName: "files_read", ok: true, content: "body" });
    expect(t2.next.type).toBe("call_model"); // both done -> back to the model
  });

  test("approval=approve dispatches the held tool call", () => {
    let s = reduce(initialState(), { type: "user_message", text: "delete X" }).state;
    const call = toolCall("c1", "files.delete");
    s = reduce(s, modelEvent(modelResponse("", [call]), { c1: "destructive" })).state;
    const { next } = reduce(s, { type: "approval", callId: "c1", decision: "approve" });
    expect(next).toEqual({ type: "call_tool", call });
  });

  test("approval=deny records the refusal and returns to the model", () => {
    let s = reduce(initialState(), { type: "user_message", text: "delete X" }).state;
    const call = toolCall("c1", "files.delete");
    s = reduce(s, modelEvent(modelResponse("", [call]), { c1: "destructive" })).state;
    const { state, next } = reduce(s, { type: "approval", callId: "c1", decision: "deny" });
    expect(next.type).toBe("call_model");
    expect(state.messages.at(-1)).toMatchObject({ role: "tool", toolCallId: "c1", ok: false });
  });

  test("a full find-and-summarize turn drives end to end", () => {
    let s = initialState("You are a helpful agent.");

    // user asks
    let step = reduce(s, { type: "user_message", text: "Summarize my notes." });
    expect(step.next.type).toBe("call_model");
    s = step.state;

    // model decides to search (safe)
    const search = toolCall("c1", "files_search", { query: "notes" });
    step = reduce(s, modelEvent(modelResponse("", [search]), { c1: "safe" }));
    expect(step.next).toEqual({ type: "call_tool", call: search });
    s = step.state;

    // search result -> back to model
    step = reduce(s, { type: "tool_result", callId: "c1", toolName: "files_search", ok: true, content: "notes.md" });
    expect(step.next.type).toBe("call_model");
    s = step.state;

    // model reads the file (safe)
    const read = toolCall("c2", "files_read", { path: "notes.md" });
    step = reduce(s, modelEvent(modelResponse("", [read]), { c2: "safe" }));
    expect(step.next).toEqual({ type: "call_tool", call: read });
    s = step.state;

    // read result -> back to model
    step = reduce(s, { type: "tool_result", callId: "c2", toolName: "files_read", ok: true, content: "buy milk" });
    expect(step.next.type).toBe("call_model");
    s = step.state;

    // model summarizes -> final answer
    step = reduce(s, modelEvent(modelResponse("Your notes say: buy milk.")));
    expect(step.next).toEqual({ type: "respond", text: "Your notes say: buy milk." });
    expect(step.state.status).toBe("done");
  });

  test("a tool_result that does not match the in-flight call is rejected", () => {
    let s = reduce(initialState(), { type: "user_message", text: "go" }).state;
    const call = toolCall("c1", "files_search");
    s = reduce(s, modelEvent(modelResponse("", [call]), { c1: "safe" })).state;
    expect(() =>
      reduce(s, { type: "tool_result", callId: "WRONG", toolName: "x", ok: true, content: "" }),
    ).toThrow();
  });

  test("reduce never mutates the input state (immutability)", () => {
    const s0 = initialState();
    const frozen = JSON.stringify(s0);
    reduce(s0, { type: "user_message", text: "hi" });
    expect(JSON.stringify(s0)).toBe(frozen);
  });
});
