import { z } from "zod";
import { defineMethod } from "../method";
import { requestAutomationPermission } from "../../tools/macos/automation-permission";

/**
 * Ask macOS for Automation / Apple Events consent for the built-in Apple app actions (Reminders,
 * Calendar, Notes, Mail, and Music). `prompt` false is a non-prompting summary for onboarding UI;
 * `prompt` true runs read-only probes through the same osascript path the real tools use.
 */
export const method = defineMethod({
  name: "cu.automationPermission",
  params: z.object({ prompt: z.boolean().optional() }),
  async handle(params) {
    const result = await requestAutomationPermission(params.prompt ?? false);
    return {
      available: result.available,
      trusted: result.trusted,
      prompted: result.prompted,
      items: result.items.map((item) => ({
        id: item.id,
        name: item.name,
        status: item.status,
        ...(item.error ? { error: item.error } : {}),
      })),
    };
  },
});
