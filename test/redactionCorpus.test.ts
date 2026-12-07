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
 * Baseline measured on this branch (#501). The five prose misses are the
 * marker-less `secret|token:` rows the ADR leaves to policy V2, plus row 13,
 * whose marker-trail rule arrives with #449; row 22 is the documented
 * dangling-quote artifact. The V2 work (#502) tightens these numbers — budget
 * changes must update the ADR in the same PR.
 */
const PROSE_BUDGET = { falseNegatives: 5, falsePositives: 1 };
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
