/**
 * Property-based fuzz tests for secret redaction (#415).
 *
 * A deterministic seeded generator composes strings from fake secret shapes
 * (OpenAI/Anthropic/GitHub/GitLab PATs, JWTs, key=value pairs, Azure storage
 * connection strings with AccountKey, long base64 runs, SAS-style URLs,
 * Bearer tokens) mixed with plain text, and asserts the global invariant:
 * no declared secret substring survives redaction.
 *
 * No external dependencies and a fixed seed: the suite is reproducible and
 * runs well under 5s inside test:unit. All secrets are obviously fake
 * ("sk-FAKE-...", "FAKEVAL...", "FAKESIG...").
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redactSensitive } from "../src/conversationExport";
import { redactDiagnosticValue } from "../src/diagnostics";

/** Cases per function (issue requires >=100). */
const CASES_PER_FUNCTION = 150;
/** Fixed seed derived from the issue number: fully deterministic. */
const SEED = 0x415;

const WORD = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BEARER = "ABCDEF0123456789abcdef._-";
const PLAIN_WORDS = [
  "lorem", "ipsum", "dolor", "status", "ready", "request", "response",
  "latency", "model", "retry", "timeout", "payload",
] as const;

type Rng = () => number;

/** Mulberry32: small deterministic PRNG so every run reproduces identical cases. */
function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function randString(rng: Rng, alphabet: string, minLength: number, maxLength: number): string {
  const length = minLength + Math.floor(rng() * (maxLength - minLength + 1));
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(rng() * alphabet.length)];
  }
  return out;
}

/**
 * Which redactor a fragment's secrets apply to. `redactDiagnosticValue`
 * intentionally redacts a narrower rule set than `redactSensitive`
 * (e.g. no generic 40+ alphanumeric rule, no Azure keyword rules), so
 * fragments exercising export-only shapes are not asserted there.
 */
type Scope = "both" | "export" | "diagnostic";

interface Fragment {
  text: string;
  /** Secret substrings that must not survive redaction of this fragment. */
  secrets: string[];
}

interface Builder {
  /** Coverage label for generator-shape assertions. */
  coverageKind: string;
  scope: Scope;
  build(rng: Rng): Fragment;
}

function plainFragment(rng: Rng): Fragment {
  const count = 1 + Math.floor(rng() * 4);
  const words: string[] = [];
  for (let i = 0; i < count; i += 1) {
    words.push(pick(rng, PLAIN_WORDS));
  }
  return { text: words.join(" "), secrets: [] };
}

function skKeyFragment(rng: Rng): Fragment {
  const prefix = pick(rng, ["sk-", "sk-proj-", "sk-ant-"] as const);
  const key = `${prefix}FAKE${randString(rng, WORD, 24, 32)}`;
  return { text: key, secrets: [key] };
}

function ghTokenFragment(rng: Rng): Fragment {
  const prefix = pick(rng, ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-"] as const);
  const token = `${prefix}${randString(rng, WORD, 24, 40)}`;
  return { text: token, secrets: [token] };
}

function jwtFragment(rng: Rng): Fragment {
  const jwt = `eyJ${randString(rng, B64URL, 8, 16)}.${randString(rng, B64URL, 8, 24)}.${randString(rng, B64URL, 8, 24)}`;
  return { text: jwt, secrets: [jwt] };
}

function passwordFragment(rng: Rng): Fragment {
  const keyword = pick(rng, ["password", "passwd", "pwd"] as const);
  const separator = pick(rng, ["=", ":"] as const);
  const value = `FAKEVAL${randString(rng, WORD, 12, 20)}`;
  return { text: `${keyword}${separator}${value}`, secrets: [value] };
}

function extendedKeyValFragment(rng: Rng): Fragment {
  const keyword = pick(rng, [
    "client_secret", "api_key", "access_key", "secret_key",
    "private_key", "access_token", "auth_token",
  ] as const);
  const value = `FAKESECRET${randString(rng, WORD, 16, 24)}`;
  const style = Math.floor(rng() * 3);
  let text: string;
  if (style === 0) {
    // JSON-style quoted key (#396 rule 1).
    text = `"${keyword}": "${value}"`;
  } else if (style === 1) {
    text = `${keyword}=${value}`;
  } else {
    text = `${keyword}: ${value}`;
  }
  return { text, secrets: [value] };
}

function genericKeywordFragment(rng: Rng): Fragment {
  const keyword = pick(rng, ["secret", "token"] as const);
  const value = `FAKEGENERIC${randString(rng, WORD, 16, 24)}`;
  // #396 rule 3: generic keywords only redact with `=`, not `:`.
  return { text: `${keyword}=${value}`, secrets: [value] };
}

function buildAzureConnectionString(rng: Rng): { connectionString: string; accountName: string; accountKey: string } {
  const accountName = `FAKESTORE${randString(rng, WORD, 4, 10)}`;
  const core = randString(rng, B64, 40, 48);
  const special = pick(rng, ["+", "/"] as const);
  const midpoint = Math.floor(core.length / 2);
  const withSpecial = `${core.slice(0, midpoint)}${special}${core.slice(midpoint + 1)}`;
  const accountKey = `${withSpecial}${pick(rng, ["", "=", "=="] as const)}`;
  const connectionString =
    `DefaultEndpointsProtocol=https;AccountName=${accountName};` +
    `AccountKey=${accountKey};EndpointSuffix=core.windows.net`;
  return { connectionString, accountName, accountKey };
}

/**
 * Export scope: #396 redacts the whole Azure connection string, so both
 * AccountName and AccountKey must disappear.
 */
function azureExportFragment(rng: Rng): Fragment {
  const { connectionString, accountName, accountKey } = buildAzureConnectionString(rng);
  return { text: connectionString, secrets: [accountName, accountKey] };
}

/**
 * Diagnostic scope: the connection string is swallowed by the URL rule and
 * the AccountKey run is then redacted by the base64 rule. AccountName is
 * deliberately not asserted here: it is a username-like value, not a secret,
 * and diagnostics legitimately keep host-like debugging context.
 */
function azureDiagnosticFragment(rng: Rng): Fragment {
  const { connectionString, accountKey } = buildAzureConnectionString(rng);
  return { text: connectionString, secrets: [accountKey] };
}

function base64Fragment(rng: Rng): Fragment {
  const core = randString(rng, B64, 40, 72);
  const special = pick(rng, ["+", "/", "="] as const);
  let run: string;
  if (special === "=") {
    run = `${core}=${pick(rng, ["", "="] as const)}`;
  } else {
    const midpoint = Math.floor(core.length / 2);
    run = `${core.slice(0, midpoint)}${special}${core.slice(midpoint + 1)}`;
  }
  return { text: run, secrets: [run] };
}

/** Pure-alphanumeric 40+ run: only `redactSensitive` redacts it (#396 rule). */
function longAlnumFragment(rng: Rng): Fragment {
  const run = randString(rng, WORD, 40, 60);
  return { text: run, secrets: [run] };
}

function bearerFragment(rng: Rng): Fragment {
  const token = randString(rng, BEARER, 24, 40);
  return { text: `Bearer ${token}`, secrets: [token] };
}

/** SAS-style URL: diagnostics withhold the query string (which carries the sig). */
function sasUrlFragment(rng: Rng): Fragment {
  const sig = `FAKESIG${randString(rng, WORD, 24, 36)}`;
  const url = `https://fakesas.blob.core.windows.net/container?sv=2024-05-04&sr=c&sig=${sig}&se=2027-01-01T00%3A00%3A00Z`;
  return { text: url, secrets: [sig] };
}

const BUILDERS: readonly Builder[] = [
  { coverageKind: "plain", scope: "both", build: plainFragment },
  { coverageKind: "sk-key", scope: "both", build: skKeyFragment },
  { coverageKind: "gh-token", scope: "both", build: ghTokenFragment },
  { coverageKind: "jwt", scope: "both", build: jwtFragment },
  { coverageKind: "keyval-strict", scope: "both", build: passwordFragment },
  { coverageKind: "bearer", scope: "both", build: bearerFragment },
  { coverageKind: "base64", scope: "both", build: base64Fragment },
  { coverageKind: "keyval-extended", scope: "export", build: extendedKeyValFragment },
  { coverageKind: "keyval-generic", scope: "export", build: genericKeywordFragment },
  { coverageKind: "azure-conn", scope: "export", build: azureExportFragment },
  { coverageKind: "long-alnum", scope: "export", build: longAlnumFragment },
  { coverageKind: "azure-conn", scope: "diagnostic", build: azureDiagnosticFragment },
  { coverageKind: "sas-url", scope: "diagnostic", build: sasUrlFragment },
];

function appliesTo(scope: Scope, fn: "export" | "diagnostic"): boolean {
  return scope === "both" || scope === fn;
}

interface FuzzCase {
  text: string;
  secrets: string[];
  kinds: Map<string, number>;
}

function generateCase(rng: Rng, fn: "export" | "diagnostic"): FuzzCase {
  const pool = BUILDERS.filter((builder) => appliesTo(builder.scope, fn));
  const fragmentCount = 3 + Math.floor(rng() * 6); // 3..8 fragments per case
  const parts: string[] = [];
  const secrets: string[] = [];
  const kinds = new Map<string, number>();
  for (let i = 0; i < fragmentCount; i += 1) {
    const builder = pick(rng, pool);
    const fragment = builder.build(rng);
    parts.push(fragment.text);
    secrets.push(...fragment.secrets);
    kinds.set(builder.coverageKind, (kinds.get(builder.coverageKind) ?? 0) + 1);
  }
  return { text: parts.join(" "), secrets, kinds };
}

function runFuzz(fn: "export" | "diagnostic", redact: (text: string) => string, seedOffset: number): void {
  const rng = createRng(SEED + seedOffset);
  const totalKinds = new Map<string, number>();
  for (let i = 0; i < CASES_PER_FUNCTION; i += 1) {
    const { text, secrets, kinds } = generateCase(rng, fn);
    for (const [kind, count] of kinds) {
      totalKinds.set(kind, (totalKinds.get(kind) ?? 0) + count);
    }

    const output = redact(text);
    assert.equal(typeof output, "string", `case ${i}: redactor returned a non-string`);
    for (const secret of secrets) {
      assert.ok(
        !output.includes(secret),
        `case ${i} (${fn}): declared secret survived redaction: ${secret.slice(0, 16)}...`,
      );
    }
    if (secrets.length > 0) {
      assert.ok(
        output.includes("[REDACTED"),
        `case ${i} (${fn}): output carries declared secrets but no redaction marker`,
      );
    }
  }

  // Generator coverage: every applicable shape must be exercised repeatedly.
  for (const builder of BUILDERS) {
    if (!appliesTo(builder.scope, fn)) {
      continue;
    }
    const count = totalKinds.get(builder.coverageKind) ?? 0;
    assert.ok(count >= 10, `${fn}: generator never exercised shape ${builder.coverageKind} (count=${count})`);
  }
}

test(`redactSensitive fuzz: ${CASES_PER_FUNCTION} seeded cases, no declared secret survives`, () => {
  runFuzz("export", redactSensitive, 0);
});

test(`redactDiagnosticValue fuzz: ${CASES_PER_FUNCTION} seeded cases, no declared secret survives`, () => {
  runFuzz("diagnostic", redactDiagnosticValue, 1);
});

test("fuzz generator is deterministic for a fixed seed", () => {
  const first = generateCase(createRng(SEED), "export").text;
  const second = generateCase(createRng(SEED), "export").text;
  assert.equal(first, second);
});