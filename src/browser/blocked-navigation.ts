import type { ToolResult } from "../tools/types";
import type { PageView } from "./session-types";

export function isBlockedNavigation(view: Pick<PageView, "url">): boolean {
  return view.url.startsWith("chrome-error");
}

export function blockedNavigationResult(action: string): ToolResult {
  return {
    ok: false,
    content:
      `${action}, but the page tried to navigate to a site that is not on the allowed-sites ` +
      "list, so the navigation was blocked. Use browse_read on an allowed site to continue.",
  };
}
