import type { CdpClient } from "./cdp";
import { boxCenter } from "./perception";

export async function hoverElement(input: {
  readonly c: CdpClient;
  readonly sess: string;
  readonly backendNodeId: number;
}): Promise<void> {
  const { c, sess, backendNodeId } = input;
  await c.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, sess);
  const box = await c.send<{ model: { content: number[] } }>("DOM.getBoxModel", { backendNodeId }, sess);
  const { x, y } = boxCenter(box.model.content);
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" }, sess);
}
