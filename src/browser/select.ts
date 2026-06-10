import { CdpClient } from "./cdp";
import type { ElementTarget } from "./session";

export async function selectNativeOption(input: {
  readonly c: CdpClient;
  readonly sess: string;
  readonly backendNodeId: number;
  readonly target: ElementTarget;
  readonly option: string;
}): Promise<void> {
  const { c, sess, backendNodeId, target, option } = input;
  await c.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sess);
  await c.send("DOM.focus", { backendNodeId }, sess);
  const resolved = await c.send<{ object?: { objectId?: string } }>("DOM.resolveNode", { backendNodeId }, sess);
  const objectId = resolved.object?.objectId;
  if (objectId === undefined) throw new Error(`could not select an option in ${target.role} "${target.name}"`);

  const picked = await c.send<{ result?: { value?: string }; exceptionDetails?: unknown }>(
    "Runtime.callFunctionOn",
    {
      objectId,
      arguments: [{ value: option }],
      returnByValue: true,
      functionDeclaration: `function(choice) {
        if (!(this instanceof HTMLSelectElement)) {
          throw new Error("target is not a native select control; use browse_click for custom dropdowns");
        }
        const wanted = String(choice || "").trim();
        const wantedLower = wanted.toLowerCase();
        const options = Array.from(this.options);
        const match = options.find((o) => o.value === wanted) ||
          options.find((o) => (o.label || o.textContent || "").trim().toLowerCase() === wantedLower) ||
          options.find((o) => (o.label || o.textContent || "").trim().toLowerCase().includes(wantedLower));
        if (!match) {
          const available = options.slice(0, 12).map((o) => (o.label || o.textContent || o.value || "").trim()).filter(Boolean).join(", ");
          throw new Error("no option matched '" + wanted + "'" + (available ? ". Available: " + available : ""));
        }
        this.value = match.value;
        this.dispatchEvent(new Event("input", { bubbles: true }));
        this.dispatchEvent(new Event("change", { bubbles: true }));
        return (match.label || match.textContent || match.value || "").trim();
      }`,
    },
    sess,
  );
  if (picked.exceptionDetails !== undefined) {
    // Surface the in-page error: it carries the available-options list the model needs to retry.
    const details = picked.exceptionDetails as { exception?: { description?: string }; text?: string };
    const reason = (details.exception?.description ?? details.text ?? "").split("\n")[0]?.replace(/^Error:\s*/, "") ?? "";
    throw new Error(`could not select "${option}" in ${target.role} "${target.name}"${reason ? `: ${reason}` : ""}`);
  }
}
