import { describe, expect, test } from "bun:test";

import { GENERATED_STATS } from "../../scripts/generated-stats.generated";
import {
  humanLoopClass,
  humanLoopRequirement,
  unclassifiedToolNames,
  FULL_ACCESS_HUMAN_LOOP_NOTE,
} from "./human-loop";

describe("access/human-loop policy", () => {
  test("every generated tool has an explicit human-loop class", () => {
    expect(unclassifiedToolNames(GENERATED_STATS.tools)).toEqual([]);
  });

  test("classifies the high-risk write surfaces distinctly", () => {
    expect(humanLoopClass("files_write")).toBe("workspace_write");
    expect(humanLoopClass("browse_execute")).toBe("browser_action");
    expect(humanLoopClass("desktop_click")).toBe("desktop_control");
    expect(humanLoopClass("add_calendar_event")).toBe("personal_app_write");
    expect(humanLoopClass("run_command")).toBe("shell_escape");
  });

  test("maps access levels to the human-loop requirement without changing full-access semantics", () => {
    expect(humanLoopRequirement("ask", "files_write", "caution")).toBe("per_action");
    expect(humanLoopRequirement("read", "files_write", "caution")).toBe("not_available");
    expect(humanLoopRequirement("full", "files_write", "caution")).toBe("session_preapproved");
    expect(humanLoopRequirement("full", "files_read", "safe")).toBe("none");
  });

  test("full access note preserves high-stakes human review", () => {
    expect(FULL_ACCESS_HUMAN_LOOP_NOTE).toContain("session-level approval");
    expect(FULL_ACCESS_HUMAN_LOOP_NOTE).toContain("money");
    expect(FULL_ACCESS_HUMAN_LOOP_NOTE).toContain("deleting data");
  });
});
