import { z } from "zod";

import type { Json } from "../../shared/json";
import { desktopStageFrame } from "../../stage/frame";
import { defineTool } from "../define";
import type { ToolContext } from "../types";
import { failure, runCu, type CuResult } from "./computer-use";

type FocusWindow = NonNullable<CuResult["window"]>;

function windowLabel(window: FocusWindow | undefined): string {
  const title = window?.title?.trim() ?? "";
  return title.length > 0 ? ` window "${title}"` : " window";
}

function focusData(result: CuResult, app: string): Json {
  return {
    app,
    ...(result.window !== undefined ? { window: result.window } : {}),
    activated: result.activated === true,
    raised: result.raised === true,
    focused: result.focused === true,
  };
}

export const desktopFocusWindow = defineTool({
  name: "desktop_focus_window",
  description:
    "Bring a running Mac app/window to the front before scrolling, typing, pressing shortcuts, or reading " +
    "again. Use after desktop_list_windows when the target is not frontmost. Requires an app name or bundle " +
    "id; optional title narrows to one existing window. It does not launch apps or click inside the window. Asks first.",
  risk: "caution",
  schema: z.object({
    app: z.string().min(1).max(120),
    title: z.string().min(1).max(200).optional(),
  }),
  async run(args, ctx: ToolContext) {
    const result = await runCu({ cmd: "focus_window", app: args.app, title: args.title });
    if (result.ambiguous) return { ok: false, content: result.error ?? "That matched more than one window." };
    if (!result.ok) return failure(result, "Could not focus that window");
    const app = result.app ?? args.app;
    ctx.onStage?.(
      desktopStageFrame(app, [], {
        verb: "focus",
        intent: `Focusing ${app}${windowLabel(result.window)}`,
      }),
    );
    return {
      ok: true,
      content: `Focused ${app}${windowLabel(result.window)}.`,
      data: focusData(result, app),
    };
  },
});
