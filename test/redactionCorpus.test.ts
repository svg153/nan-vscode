import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { redactSensitive } from "../src/conversationExport";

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
 * Budget after the V2 policy (#502). Residuals:
 * - FN 2: row s2 (`hunter2`) is shape-undetectable by design, and row s13
 *   (`password=[REDACTED] hunter2`) needs the marker-trail rule from #449;
 *   #449 drops this to 1.
 * - FP 2: row b20 (`token: "gpt-4o-mini"`, a quoted model id that looks
 *   secret-shaped) and row b22 (a long benign value after a strict key, which
 *   the ADR already counts as an FP for every variant).
 * Budget changes must update the ADR in the same PR.
 */
const PROSE_BUDGET = { falseNegatives: 2, falsePositives: 2 };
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

test("a benign line that starts being mangled fails the budget", () => {
  const fixture: CorpusRow[] = [{ id: "b1", text: "Latency token: 500ms", class: "benign" }];

  // Sanity check on the classifier: it flags a changed benign line.
  const { falsePositives } = evaluate([{ ...fixture[0], text: "password = hunter2" }]);
  assert.equal(falsePositives.length, 1);
  assert.equal(evaluate(fixture).falsePositives.length, 0);
});
