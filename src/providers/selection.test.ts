import { test, expect, describe } from "bun:test";
import { modelOfSession, MODEL_SET } from "./selection";
import type { SessionEvent } from "../sessions/types";
import type { Json } from "../shared/json";

function ev(seq: number, kind: string, data: Json): SessionEvent {
  return { seq, at: `t${seq}`, kind, data };
}

describe("providers/selection", () => {
  test("no model_set means null (the provider default is used)", () => {
    expect(modelOfSession([ev(1, "user_message", { text: "hi" })])).toBeNull();
    expect(modelOfSession([])).toBeNull();
  });

  test("a model_set selects that model (no effort by default)", () => {
    expect(modelOfSession([ev(1, MODEL_SET, { model: "gpt-5.5" })])).toEqual({ model: "gpt-5.5" });
  });

  test("a valid effort is carried alongside the model", () => {
    expect(modelOfSession([ev(1, MODEL_SET, { model: "gpt-5.5", effort: "high" })])).toEqual({
      model: "gpt-5.5",
      effort: "high",
    });
  });

  test("the latest valid model_set wins", () => {
    const s = modelOfSession([
      ev(1, MODEL_SET, { model: "gpt-5.5", effort: "low" }),
      ev(2, MODEL_SET, { model: "gpt-5.5-codex", effort: "medium" }),
    ]);
    expect(s).toEqual({ model: "gpt-5.5-codex", effort: "medium" });
  });

  test("an unknown effort is dropped but the model stays", () => {
    expect(modelOfSession([ev(1, MODEL_SET, { model: "gpt-5.5", effort: "turbo" })])).toEqual({ model: "gpt-5.5" });
  });

  test("a malformed model_set (missing or empty model) is ignored", () => {
    expect(modelOfSession([ev(1, MODEL_SET, { effort: "high" })])).toBeNull();
    expect(modelOfSession([ev(1, MODEL_SET, { model: "" })])).toBeNull();
    expect(modelOfSession([ev(1, MODEL_SET, "nope" as Json)])).toBeNull();
  });
});
