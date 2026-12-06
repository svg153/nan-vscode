/**
 * Cancellable, bounded-read index for "NaN Builders: Search Exported
 * Conversations" (issue #433).
 *
 * The command hands this module injected list/read/cancel functions so the
 * indexing loop stays unit-testable without a VS Code host. Every file read
 * is capped at {@link capBytes} and the cancellation predicate is consulted
 * before and after each file, so a cancelled search stops promptly instead of
 * walking the whole workspace.
 */

import { open } from "node:fs/promises";
import { EXPORTED_CONVERSATION_TEXT_LIMIT, type ExportedConversationFile } from "./exportedConversationSearch";

/**
 * Default per-file read cap in bytes (64 KiB). Enough to index conversation
 * headers and opening turns without pulling megabyte-sized exports fully into
 * memory. Configurable through `nanBuilders.exportSearchFileCapKb`.
 */
export const EXPORTED_CONVERSATION_READ_CAP_BYTES = 64 * 1024;

/** Thrown when the search is cancelled; callers treat it as a clean abort. */
export class ExportSearchCancelledError extends Error {
  constructor() {
    super("Exported conversation search was cancelled.");
    this.name = "ExportSearchCancelledError";
  }
}

/** True when `error` is the clean cancellation abort of an indexed search. */
export function isExportSearchCancelled(error: unknown): boolean {
  return error instanceof ExportSearchCancelledError;
}

/**
 * Reads at most `capBytes` bytes from `filePath` with a single positional
 * read, so large exports never pull more than the cap into memory.
 */
export async function readFileBounded(filePath: string, capBytes: number): Promise<Uint8Array> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(Math.max(0, capBytes));
    const { bytesRead } = await handle.read(buffer, 0, capBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Host-provided primitives for the indexing loop; all are injected for tests. */
export interface ExportedConversationIndexDeps {
  /** Posix paths of candidate Markdown files, already narrowed by root. */
  listMarkdownFiles: () => Promise<readonly string[]>;
  /**
   * Reads at most `capBytes` bytes from `path`. Implementations must not
   * read more than the cap; unresolved file errors should surface here.
   */
  readBounded: (path: string, capBytes: number) => Promise<Uint8Array>;
  /** Cancellation predicate consulted before and after each file read. */
  isCancelled?: () => boolean;
}

export interface ExportedConversationIndexOptions {
  /** Per-file read cap in bytes; defaults to {@link EXPORTED_CONVERSATION_READ_CAP_BYTES}. */
  capBytes?: number;
}

/**
 * Indexes the listed Markdown files into searchable entries. Reads are
 * capped at `capBytes`; unreadable files stay searchable by name and path.
 * Throws {@link ExportSearchCancelledError} as soon as cancellation is
 * requested, leaving remaining files unread.
 */
export async function indexExportedConversations(
  deps: ExportedConversationIndexDeps,
  options: ExportedConversationIndexOptions = {},
): Promise<ExportedConversationFile[]> {
  const capBytes = options.capBytes ?? EXPORTED_CONVERSATION_READ_CAP_BYTES;
  const isCancelled = deps.isCancelled ?? (() => false);
  if (isCancelled()) {
    throw new ExportSearchCancelledError();
  }
  const paths = await deps.listMarkdownFiles();
  const entries: ExportedConversationFile[] = [];
  for (const posixPath of paths) {
    if (isCancelled()) {
      throw new ExportSearchCancelledError();
    }
    let text = "";
    try {
      const bytes = await deps.readBounded(posixPath, capBytes);
      text = new TextDecoder().decode(bytes).slice(0, EXPORTED_CONVERSATION_TEXT_LIMIT);
    } catch (error) {
      if (isCancelled()) {
        throw new ExportSearchCancelledError();
      }
      // Unreadable files stay searchable by name and path.
    }
    entries.push({ path: posixPath, text });
    if (isCancelled()) {
      throw new ExportSearchCancelledError();
    }
  }
  return entries;
}