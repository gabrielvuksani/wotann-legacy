import { expect, test, describe } from "bun:test";
import { desktopStageFrame, type DesktopElement } from "./frame";

const elements: readonly DesktopElement[] = [
  { role: "AXWindow", name: "Mail", depth: 0 },
  { role: "AXButton", name: "Send", depth: 2 },
  { role: "AXTextField", name: "To", depth: 2 },
];

describe("desktopStageFrame", () => {
  test("uses the app name as the frame's url and title", () => {
    const frame = desktopStageFrame("Mail", elements, { verb: "read", intent: "Reading Mail" });
    expect(frame.url).toBe("Mail");
    expect(frame.title).toBe("Mail");
    expect(frame.verb).toBe("read");
    expect(frame.intent).toBe("Reading Mail");
    expect(frame.elements).toHaveLength(3);
  });

  test("flags the matching element as the target, case-insensitively", () => {
    const frame = desktopStageFrame("Mail", elements, {
      verb: "click",
      intent: "Clicking Send",
      target: { role: "axbutton", name: "send" },
    });
    const send = frame.elements.find((el) => el.name === "Send");
    const other = frame.elements.find((el) => el.name === "To");
    expect(send?.target).toBe(true);
    expect(other?.target).toBeUndefined();
    expect(frame.target).toEqual({ role: "axbutton", name: "send" });
  });

  test("omits target when the action has none, and never marks an element", () => {
    const frame = desktopStageFrame("Finder", elements, { verb: "read", intent: "Reading Finder" });
    expect(frame.target).toBeUndefined();
    expect(frame.elements.every((el) => el.target === undefined)).toBe(true);
  });

  test("does not mutate the input elements", () => {
    const input: DesktopElement[] = [{ role: "AXButton", name: "Send", depth: 0 }];
    desktopStageFrame("Mail", input, { verb: "click", intent: "x", target: { role: "AXButton", name: "Send" } });
    expect(input[0]).not.toHaveProperty("target");
  });

  test("carries a pixel cursor for coordinate-based visual actions", () => {
    const frame = desktopStageFrame("Screen", [], {
      verb: "click",
      intent: "Clicking visual point",
      cursor: { x: 420, y: 240, width: 1200, height: 800, space: "screenshot", label: "visual point" },
    });

    expect(frame.cursor).toEqual({
      x: 420,
      y: 240,
      width: 1200,
      height: 800,
      space: "screenshot",
      label: "visual point",
    });
  });
});
