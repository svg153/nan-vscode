import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

/**
 * Docs guard (#315): `docs/DEPENDENCY-OVERRIDES.md` had drifted far enough to
 * describe overrides that no longer exist (`tar`, `handlebars`, `undici`, a
 * `glob` pin) and versions that had moved (11.0.9 vs 11.0.10). Stale security
 * documentation is worse than none, so the doc and package.json must agree.
 */
const root = resolve(__dirname, "../..");
type Overrides = Record<string, string | Record<string, string>>;

const manifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  overrides?: Overrides;
};
const doc = readFileSync(resolve(root, "docs/DEPENDENCY-OVERRIDES.md"), "utf8");
const overrides = manifest.overrides ?? {};

/** Every `key: value` pin an override actually applies, flattened. */
function pins(declared: Overrides): { package: string; dependency?: string; version: string }[] {
  const flattened: { package: string; dependency?: string; version: string }[] = [];
  for (const [name, value] of Object.entries(declared)) {
    if (typeof value === "string") {
      flattened.push({ package: name, version: value });
      continue;
    }
    for (const [dependency, version] of Object.entries(value)) {
      flattened.push({ package: name, dependency, version });
    }
  }
  return flattened;
}

test("every override pin is documented verbatim (#315)", () => {
  const all = pins(overrides);
  assert.ok(all.length > 0, "package.json must declare overrides");
  for (const pin of all) {
    const cell = pin.dependency ? `\`${pin.dependency}: ${pin.version}\`` : `\`${pin.version}\``;
    assert.ok(
      doc.includes(cell),
      `docs/DEPENDENCY-OVERRIDES.md must document ${pin.package}: ${cell}`,
    );
  }
});

test("the doc documents no override that package.json does not apply (#315)", () => {
  // Every documented package name must be a real override key, and the doc must
  // not claim a pin for a package the manifest does not override.
  const names = new Set(Object.keys(overrides));
  const table = doc.split("\n").filter((line) => /^\| `[^`]+` \|/.test(line));
  assert.ok(table.length > 0, "the active-overrides table must exist");
  for (const row of table) {
    const name = /^\| `([^`]+)` \|/.exec(row)![1]!;
    assert.ok(names.has(name), `docs name "${name}", which package.json does not override`);
  }
  // The "not overridden on purpose" section must not contradict the manifest.
  for (const stale of ["tar", "handlebars", "undici", "brace-expansion"]) {
    if (names.has(stale)) {
      assert.equal(
        doc.includes(`Not overridden on purpose`),
        false,
        "update the doc when one of these becomes a real override",
      );
    }
  }
});
