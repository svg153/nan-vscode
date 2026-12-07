import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { formatConversationJsonl, redactSensitive } from "../src/conversationExport";

interface CorpusRow {
  id: string;
  text: string;
  class: "secret" | "benign";
}

interface Corpus {
  prose: CorpusRow[];
  url: CorpusRow[];
}

const corpus = JSON.parse(
  readFileSync(resolve(__dirname, "../../test/fixtures/redaction-corpus.json"), "utf8"),
) as Corpus;

/**
 * Budget after the V2 policy (#502) on a tree that also carries #449:
 * - FN 1: row s2 (`hunter2`) is shape-undetectable by design; row s13 is now
 *   covered by the marker-trail rule.
 * - FP 2: row b20 (`token: "gpt-4o-mini"`, a quoted model id that looks
 *   secret-shaped) and row b22 (a long benign value after a strict key, which
 *   the ADR already counts as an FP for every variant).
 * Budget changes must update the ADR in the same PR.
 */
const PROSE_BUDGET = { falseNegatives: 1, falsePositives: 2 };
const URL_BUDGET = { falseNegatives: 0, falsePositives: 0 };

function evaluate(rows: CorpusRow[]): { falseNegatives: string[]; falsePositives: string[] } {
  const falseNegatives: string[] = [];
  const falsePositives: string[] = [];
  for (const row of rows) {
    const redacted = redactSensitive(row.text);
    if (row.class === "secret") {
      if (redacted === row.text || !redacted.includes("[REDACTED")) {
        falseNegatives.push(`${row.id}: ${row.text}`);
      }
    } else if (redacted !== row.text) {
      falsePositives.push(`${row.id}: ${row.text} -> ${redacted}`);
    }
  }
  return { falseNegatives, falsePositives };
}

test("the corpus keeps both classes for every surface", () => {
  assert.equal(corpus.prose.length, 23);
  assert.equal(corpus.url.length, 17);
  for (const group of [corpus.prose, corpus.url]) {
    assert.ok(group.some((row) => row.class === "secret"));
    assert.ok(group.some((row) => row.class === "benign"));
  }
});

test("prose corpus stays within the ADR false-negative/false-positive budget", () => {
  const { falseNegatives, falsePositives } = evaluate(corpus.prose);

  assert.ok(
    falseNegatives.length <= PROSE_BUDGET.falseNegatives,
    `prose FN ${falseNegatives.length} > ${PROSE_BUDGET.falseNegatives}:\n${falseNegatives.join("\n")}`,
  );
  assert.ok(
    falsePositives.length <= PROSE_BUDGET.falsePositives,
    `prose FP ${falsePositives.length} > ${PROSE_BUDGET.falsePositives}:\n${falsePositives.join("\n")}`,
  );
});

test("URL corpus redacts every credential and mangles no benign line", () => {
  const { falseNegatives, falsePositives } = evaluate(corpus.url);

  assert.ok(
    falseNegatives.length <= URL_BUDGET.falseNegatives,
    `URL FN ${falseNegatives.length} > ${URL_BUDGET.falseNegatives}:\n${falseNegatives.join("\n")}`,
  );
  assert.ok(
    falsePositives.length <= URL_BUDGET.falsePositives,
    `URL FP ${falsePositives.length} > ${URL_BUDGET.falsePositives}:\n${falsePositives.join("\n")}`,
  );
});

test("the JSONL surface redacts the same corpus rows as the prose surface (#556)", () => {
  const rows = [...corpus.prose, ...corpus.url];
  const snapshot = {
    modelId: "nan/test-model",
    timestamp: "2025-06-15T12:00:00.000Z",
    turns: rows.map((row) => ({ role: "user" as const, text: row.text })),
  };

  const lines = formatConversationJsonl(snapshot).split("\n");
  assert.equal(lines.length, rows.length, "one JSONL record per corpus row");

  // Compare against the prose classifier: the JSONL surface must not be weaker.
  const { falseNegatives } = evaluate(rows);
  const expectedRedacted = new Set(falseNegatives.map((entry) => entry.slice(0, entry.indexOf(":"))));

  rows.forEach((row, index) => {
    const record = JSON.parse(lines[index]!) as { text: string };
    assert.doesNotThrow(() => JSON.parse(lines[index]!));
    if (row.class === "secret" && !expectedRedacted.has(row.id)) {
      assert.ok(
        record.text !== row.text && record.text.includes("[REDACTED"),
        `${row.id} leaked into the JSONL surface: ${record.text}`,
      );
    }
    if (row.class === "benign") {
      // JSON encoding must be lossless: a benign line is unchanged after decoding.
      assert.equal(record.text, redactSensitive(row.text), `${row.id} changed on the JSONL surface`);
    }
  });
});

test("a benign line that starts being mangled fails the budget", () => {  const fixture: CorpusRow[] = [{ id: "b1", text: "Latency token: 500ms", class: "benign" }];

  // Sanity check on the classifier: it flags a changed benign line.
  const { falsePositives } = evaluate([{ ...fixture[0], text: "password = hunter2" }]);
  assert.equal(falsePositives.length, 1);
  assert.equal(evaluate(fixture).falsePositives.length, 0);
});
