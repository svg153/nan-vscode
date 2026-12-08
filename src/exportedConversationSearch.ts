/**
 * Pure search model for "NaN Builders: Search Exported Conversations".
 *
 * Kept free of `vscode` imports so the filter can be unit tested without a
 * host (issue #417). The command feeds it Markdown files found under the
 * configured export directory; it never assumes fixed file names.
 */

/** Maximum characters of file content kept per file for text matching. */
export const EXPORTED_CONVERSATION_TEXT_LIMIT = 4_000;

/** One exported conversation Markdown file as the picker needs it. */
export interface ExportedConversationFile {
  /** Full file path in posix form (forward slashes), used for display and matching. */
  readonly path: string;
  /** File content truncated to {@link EXPORTED_CONVERSATION_TEXT_LIMIT} chars; "" when unreadable. */
  readonly text: string;
}

/** One picker row; `path` is opened with vscode.open when the row is selected. */
export interface ExportedConversationPickItem {
  readonly path: string;
  readonly label: string;
  readonly description: string;
  readonly detail: string;
}

/** Lowercases and collapses a query into tokens; empty query yields no tokens. */
function tokenize(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter((token) => token.length > 0);
}

/**
 * True when every query token appears in the file name, path, or content.
 * An empty query matches everything.
 */
export function matchesExportedConversationQuery(file: ExportedConversationFile, query: string): boolean {
  const tokens = tokenize(query);
  if (tokens.length === 0) {
    return true;
  }
  const haystack = `${file.path} ${file.text}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/** Filters exported conversations by query text (file name, path, and content). */
export function filterExportedConversations(
  files: readonly ExportedConversationFile[],
  query: string,
): ExportedConversationFile[] {
  return files.filter((file) => matchesExportedConversationQuery(file, query));
}

/** File name portion of a posix path, for picker labels. */
export function exportedConversationName(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}

/** Directory portion of a posix path ("." for a bare file name), for descriptions. */
export function exportedConversationDirectory(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return slash === -1 ? "." : normalized.slice(0, slash);
}

/** First non-empty line of the content, truncated, as a picker hint. */
function firstContentLine(text: string): string {
  const line = text
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  if (!line) {
    return "";
  }
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

/**
 * Formats filtered files for the Quick Pick. Label is the file name, the
 * description the containing directory, and the detail the first content line
 * when available.
 */
export function buildExportedConversationPickItems(
  files: readonly ExportedConversationFile[],
): ExportedConversationPickItem[] {
  return files.map((file) => {
    const detail = firstContentLine(file.text);
    return {
      path: file.path,
      label: exportedConversationName(file.path),
      description: exportedConversationDirectory(file.path),
      detail: detail || "(empty file)",
    };
  });
}