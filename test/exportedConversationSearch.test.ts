import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  EXPORTED_CONVERSATION_TEXT_LIMIT,
  buildExportedConversationPickItems,
  exportedConversationDirectory,
  exportedConversationName,
  filterExportedConversations,
  matchesExportedConversationQuery,
  type ExportedConversationFile,
} from "../src/exportedConversationSearch";

// Compiled tests run from out/test, so the fixtures live two levels up.
const FIXTURE_ROOT = path.join(__dirname, "..", "..", "test", "fixtures", "exported");

/**
 * Loads the fixture Markdown files the same way the command loads the
 * configured export directory: full posix path plus truncated text.
 */
function loadFixtureFiles(): ExportedConversationFile[] {
  const files: ExportedConversationFile[] = [];
  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(entryPath);
      } else if (entry.name.endsWith(".md")) {
        files.push({
          path: entryPath.replace(/\\/g, "/"),
          text: fs.readFileSync(entryPath, "utf8").slice(0, EXPORTED_CONVERSATION_TEXT_LIMIT),
        });
      }
    }
  };
  walk(FIXTURE_ROOT);
  return files;
}

test("fixtures expose exported conversation Markdown files", () => {
  const files = loadFixtureFiles();
  assert.equal(files.length, 3);
  assert.ok(files.every((file) => file.path.endsWith(".md")));
});

test("filterExportedConversations returns everything for an empty query", () => {
  const files = loadFixtureFiles();
  assert.deepEqual(filterExportedConversations(files, ""), files);
  assert.deepEqual(filterExportedConversations(files, "   "), files);
});

test("filterExportedConversations matches by file name", () => {
  const files = loadFixtureFiles();
  const matches = filterExportedConversations(files, "refactor-auth");
  assert.deepEqual(
    matches.map((file) => exportedConversationName(file.path)),
    ["2026-11-01-refactor-auth.md"],
  );
});

test("filterExportedConversations matches by content text, case-insensitively", () => {
  const files = loadFixtureFiles();
  const matches = filterExportedConversations(files, "TOKEN VALIDATION");
  assert.deepEqual(
    matches.map((file) => exportedConversationName(file.path)),
    ["2026-11-01-refactor-auth.md"],
  );
});

test("filterExportedConversations matches by directory path segment", () => {
  const files = loadFixtureFiles();
  const matches = filterExportedConversations(files, "notes");
  assert.deepEqual(
    matches.map((file) => exportedConversationName(file.path)),
    ["2026-11-05-export-ideas.md"],
  );
});

test("filterExportedConversations requires every whitespace-separated token", () => {
  const files = loadFixtureFiles();
  assert.equal(filterExportedConversations(files, "latency slow").length, 1);
  assert.equal(filterExportedConversations(files, "latency nonexistent-token").length, 0);
});

test("matchesExportedConversationQuery is false when a fixture lacks the term", () => {
  const files = loadFixtureFiles();
  const latency = files.find((file) => exportedConversationName(file.path) === "2026-11-03-debug-latency.md");
  assert.ok(latency);
  assert.equal(matchesExportedConversationQuery(latency, "auth"), false);
});

test("exportedConversationName and exportedConversationDirectory split posix and windows paths", () => {
  assert.equal(exportedConversationName("C:/exports/notes/chat.md"), "chat.md");
  assert.equal(exportedConversationName("chat.md"), "chat.md");
  assert.equal(exportedConversationDirectory("C:/exports/notes/chat.md"), "C:/exports/notes");
  assert.equal(exportedConversationDirectory("chat.md"), ".");
  assert.equal(exportedConversationDirectory("C:\\exports\\notes\\chat.md"), "C:/exports/notes");
});

test("buildExportedConversationPickItems labels rows with the file name and first content line", () => {
  const files: ExportedConversationFile[] = [
    { path: "exports/2026-11-01-refactor-auth.md", text: "# Title\n\nfirst real line\n" },
    { path: "exports/empty.md", text: "" },
    { path: "exports/long.md", text: "x".repeat(200) },
  ];
  const items = buildExportedConversationPickItems(files);
  assert.deepEqual(items.map((item) => item.label), ["2026-11-01-refactor-auth.md", "empty.md", "long.md"]);
  assert.equal(items[0].description, "exports");
  assert.equal(items[0].detail, "# Title");
  assert.equal(items[1].detail, "(empty file)");
  assert.equal(items[2].detail, `${"x".repeat(117)}...`);
});