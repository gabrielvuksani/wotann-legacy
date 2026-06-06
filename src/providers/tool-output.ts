import type { ToolMessage } from "../core/types";

/**
 * Render a tool result for the model as one string. The provider wire formats carry no separate success
 * flag - the Responses API's `function_call_output` and the chat-completions tool message are each just a
 * string - so the neutral ToolMessage's boolean `ok` would be lost on the way to the model. It could then
 * not tell a success from a failure and, in practice, told the user it had NOT done something a tool had
 * in fact completed (#138). Prefix the content with an explicit status so the outcome is unmistakable no
 * matter how the content itself reads.
 */
export function formatToolOutput(message: ToolMessage): string {
  return `${message.ok ? "Succeeded" : "Failed"}: ${message.content}`;
}
