import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  EXPORTED_CONVERSATION_TEXT_LIMIT,
} from "../src/exportedConversationSearch";
import {
  EXPORTED_CONVERSATION_READ_CAP_BYTES,
  ExportSearchCancelledError,
  indexExportedConversations,
  isExportSearchCancelled,
  readFileBounded,
  type ExportedConversationIndexDeps,
} from "../src/exportedConversationIndex";

const FIXTURE_ROOT = path.join(__dirname, "..", "..", "test", "fixtures", "exported");

/** Records read calls and serves canned content per posix path. */
function fakeDeps(
  paths: readonly string[],
  content: (p: string) => Uint8Array | Error,
  isCancelled: () => boolean = () => false,
): ExportedConversationIndexDeps & { readCalls: { path: string; capBytes: number }[] } {
  const readCalls: { path: string; capBytes: number }[] = [];
  return {
    readCalls,
    listMarkdownFiles: async () => paths,
    readBounded: async (p, capBytes) => {
      readCalls.push({ path: p, capBytes });
      const value = content(p);
      if (value instanceof Error) {
        throw value;
      }
      return value;
    },
    isCancelled,
  };
}

const encoder = new TextEncoder();

test("a pre-cancelled search rejects before reading any file", async () => {
  const deps = fakeDeps(["a.md", "b.md"], () => encoder.encode("x"), () => true);
  await assert.rejects(
    () => indexExportedConversations(deps),
    (error: unknown) => error instanceof ExportSearchCancelledError && isExportSearchCancelled(error),
  );
  assert.equal(deps.readCalls.length, 0);
});

test("cancellation mid-search stops reading the remaining files", async () => {
  let cancelled = false;
  const deps = fakeDeps(["a.md", "b.md", "c.md"], () => encoder.encode("content"), () => cancelled);
  // Flip the flag once the first file has been served so the post-read check fires.
  const originalRead = deps.readBounded;
  deps.readBounded = async (p, capBytes) => {
    const result = await originalRead(p, capBytes);
    cancelled = true;
    return result;
  };
  await assert.rejects(
    () => indexExportedConversations(deps),
    (error: unknown) => error instanceof ExportSearchCancelledError,
  );
  assert.deepEqual(
    deps.readCalls.map((call) => call.path),
    ["a.md"],
  );
});

test("the default read cap is applied to every file read", async () => {
  const deps = fakeDeps(["a.md", "b.md"], () => encoder.encode("x"));
  await indexExportedConversations(deps);
  assert.deepEqual(
    deps.readCalls.map((call) => call.capBytes),
    [EXPORTED_CONVERSATION_READ_CAP_BYTES, EXPORTED_CONVERSATION_READ_CAP_BYTES],
  );
  assert.equal(EXPORTED_CONVERSATION_READ_CAP_BYTES, 64 * 1024);
});

test("a custom cap overrides the default read cap", async () => {
  const deps = fakeDeps(["a.md"], () => encoder.encode("x"));
  await indexExportedConversations(deps, { capBytes: 1024 });
  assert.equal(deps.readCalls[0].capBytes, 1024);
});

test("indexed text is truncated to EXPORTED_CONVERSATION_TEXT_LIMIT", async () => {
  const deps = fakeDeps(["a.md"], () => encoder.encode("y".repeat(100_000)));
  const [file] = await indexExportedConversations(deps);
  assert.ok(file);
  assert.equal(file.text.length, EXPORTED_CONVERSATION_TEXT_LIMIT);
});

test("unreadable files stay searchable with empty text", async () => {
  const deps = fakeDeps(["ok.md", "broken.md"], (p) =>
    p === "broken.md" ? new Error("EACCES") : encoder.encode("# Title"),
  );
  const files = await indexExportedConversations(deps);
  assert.deepEqual(
    files.map((file) => file.text),
    ["# Title", ""],
  );
});

test("small workspaces keep identical results as a full read", async () => {
  const deps = fakeDeps(["small.md"], () => encoder.encode("# Small\n\nhello world\n"));
  const files = await indexExportedConversations(deps);
  assert.deepEqual(files, [{ path: "small.md", text: "# Small\n\nhello world\n" }]);
});

test("readFileBounded reads at most the cap from a large file on disk", async () => {
  const largePath = path.join(os.tmpdir(), `nan-export-cap-${process.pid}.md`);
  const bigContent = `${"z".repeat(EXPORTED_CONVERSATION_READ_CAP_BYTES * 2)}\n`;
  fs.writeFileSync(largePath, bigContent, "utf8");
  try {
    const bytes = await readFileBounded(largePath, EXPORTED_CONVERSATION_READ_CAP_BYTES);
    assert.equal(bytes.length, EXPORTED_CONVERSATION_READ_CAP_BYTES);
    assert.equal(new TextDecoder().decode(bytes), "z".repeat(EXPORTED_CONVERSATION_READ_CAP_BYTES));
    const full = await readFileBounded(largePath, bigContent.length * 2);
    assert.equal(new TextDecoder().decode(full), bigContent);
  } finally {
    fs.rmSync(largePath, { force: true });
  }
});

test("readFileBounded returns the whole small file", async () => {
  const smallPath = path.join(FIXTURE_ROOT, "2026-11-01-refactor-auth.md");
  const expected = fs.readFileSync(smallPath, "utf8");
  const bytes = await readFileBounded(smallPath, EXPORTED_CONVERSATION_READ_CAP_BYTES);
  assert.equal(new TextDecoder().decode(bytes), expected);
});