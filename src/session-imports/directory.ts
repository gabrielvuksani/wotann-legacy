import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  importConversationFile,
  previewConversationImportFile,
  type ConversationImportPreview,
  type ConversationImportResult,
  type ImportSource,
} from "./jsonl";

export const MAX_IMPORT_DIRECTORY_FILES = 200;

export interface ConversationImportDirectoryPreview {
  readonly path: string;
  readonly fileCount: number;
  readonly importableCount: number;
  readonly messageCount: number;
  readonly userMessageCount: number;
  readonly assistantMessageCount: number;
  readonly previews: readonly ConversationImportPreview[];
  readonly skippedFileCount: number;
  readonly truncated: boolean;
}

export interface ConversationImportDirectoryResult extends ConversationImportDirectoryPreview {
  readonly importedCount: number;
  readonly alreadyImportedCount: number;
  readonly noMessagesCount: number;
  readonly results: readonly ConversationImportResult[];
}

async function jsonlFilesInDirectory(path: string): Promise<{ files: string[]; truncated: boolean }> {
  const entries = await readdir(path, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(path, entry.name))
    .sort((a, b) => a.localeCompare(b));
  return {
    files: files.slice(0, MAX_IMPORT_DIRECTORY_FILES),
    truncated: files.length > MAX_IMPORT_DIRECTORY_FILES,
  };
}

function summarizeDirectory(
  path: string,
  previews: readonly ConversationImportPreview[],
  fileCount: number,
  truncated: boolean,
): ConversationImportDirectoryPreview {
  return {
    path,
    fileCount,
    importableCount: previews.filter((preview) => preview.messageCount > 0).length,
    messageCount: previews.reduce((sum, preview) => sum + preview.messageCount, 0),
    userMessageCount: previews.reduce((sum, preview) => sum + preview.userMessageCount, 0),
    assistantMessageCount: previews.reduce((sum, preview) => sum + preview.assistantMessageCount, 0),
    previews,
    skippedFileCount: fileCount - previews.length,
    truncated,
  };
}

export async function previewConversationImportDirectory(
  path: string,
  options: { readonly source?: ImportSource } = {},
): Promise<ConversationImportDirectoryPreview> {
  const info = await stat(path);
  if (!info.isDirectory()) throw new Error("conversation import path is not a directory");
  const { files, truncated } = await jsonlFilesInDirectory(path);
  const previews: ConversationImportPreview[] = [];
  for (const file of files) {
    try {
      previews.push(await previewConversationImportFile(file, { source: options.source }));
    } catch {
      // A folder import is a migration aid; one malformed file should not hide the rest.
    }
  }
  return summarizeDirectory(path, previews, files.length, truncated);
}

export async function importConversationDirectory(
  sessionsDir: string,
  path: string,
  options: { readonly source?: ImportSource } = {},
): Promise<ConversationImportDirectoryResult> {
  const info = await stat(path);
  if (!info.isDirectory()) throw new Error("conversation import path is not a directory");
  const { files, truncated } = await jsonlFilesInDirectory(path);
  const previews: ConversationImportPreview[] = [];
  const results: ConversationImportResult[] = [];
  for (const file of files) {
    try {
      const preview = await previewConversationImportFile(file, { source: options.source });
      previews.push(preview);
      if (preview.messageCount > 0) results.push(await importConversationFile(sessionsDir, file, { source: options.source }));
    } catch {
      // Ignore malformed files consistently with previewConversationImportDirectory.
    }
  }
  const preview = summarizeDirectory(path, previews, files.length, truncated);
  return {
    ...preview,
    importedCount: results.filter((result) => result.imported).length,
    alreadyImportedCount: results.filter((result) => result.skippedReason === "already_imported").length,
    noMessagesCount: preview.previews.filter((item) => item.messageCount === 0).length,
    results,
  };
}
