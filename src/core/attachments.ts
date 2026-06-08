import type { TextAttachment } from "./types";

export function renderTextWithAttachments(content: string, attachments?: readonly TextAttachment[]): string {
  if (attachments === undefined || attachments.length === 0) return content;
  const rendered = attachments.map((attachment) => {
    const label =
      attachment.mimeType !== undefined && attachment.mimeType.length > 0
        ? `${attachment.name} | ${attachment.mimeType}`
        : attachment.name;
    return `[${label}]\n${attachment.text}`;
  });
  const blocks = `Attached files:\n\n${rendered.join("\n\n")}`;
  return content.trim().length > 0 ? `${content}\n\n${blocks}` : blocks;
}
