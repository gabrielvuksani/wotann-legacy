import type { CuResult } from "./computer-use";

// Turn the sidecar's flat element list into a readable, indented outline (role + name), capped so a busy
// app does not flood the turn. The model reads this the way it reads the browser's accessibility outline.
// (Its own small file so computer-use.ts stays within the file-size budget.)
export function formatScreen(result: CuResult): string {
  const app = result.app ?? "the app";
  // A system Open/Save dialog (sandboxed apps host it in a separate process) blocks the app but is absent
  // from `elements`. Surface it FIRST and always, even when the app's own tree is empty, so the agent
  // never reads "no elements" and flails: it learns the real blocker and that Escape dismisses it.
  const dialog = result.blockingDialog;
  let dialogBlock = "";
  if (dialog !== undefined) {
    const buttons = (dialog.elements ?? [])
      .filter((el) => el.role === "AXButton" && el.name)
      .slice(0, 12)
      .map((el) => `"${el.name}"`);
    const buttonLine = buttons.length > 0 ? `\nIts buttons: ${buttons.join(", ")}.` : "";
    dialogBlock = `[blocking ${dialog.kind ?? "Open/Save"} dialog] ${dialog.note ?? ""}${buttonLine}\n\n`;
  }
  const elements = result.elements ?? [];
  if (elements.length === 0) {
    return `${dialogBlock}No readable elements in ${app}.`.trim();
  }
  const lines = elements.slice(0, 120).map((el) => {
    const indent = "  ".repeat(Math.min(el.depth, 8));
    const name = el.name ? ` "${el.name}"` : "";
    return `${indent}${el.role}${name}`;
  });
  return `${dialogBlock}Screen of ${app}:\n${lines.join("\n")}`;
}
