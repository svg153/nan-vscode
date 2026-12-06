import assert from "node:assert/strict";
import test from "node:test";
import {
  ConversationRecorder,
  ConversationSnapshot,
  DEFAULT_RECORD_CONVERSATIONS,
  formatConversationMarkdown,
  RECORD_CONVERSATIONS_SETTING,
  redactSensitive,
  resolveRecordingEnabled,
  type ConversationTurn,
} from "../src/conversationExport";

const MODEL_ID = "nan/claude-sonnet-4-5-20250422";
const TIMESTAMP = "2025-06-15T12:00:00.000Z";

function makeSnapshot(turns: ConversationTurn[]): ConversationSnapshot {
  return { modelId: MODEL_ID, timestamp: TIMESTAMP, turns };
}

test("redactSensitive removes OpenAI-style keys", () => {
  const input = "My key is sk-proj-abc12345678901234567890abcdefghij";
  assert.equal(redactSensitive(input), "My key is [REDACTED_API_KEY]");
});

test("redactSensitive removes long tokens (40+ chars)", () => {
  const input = "Token is abcdefghij1234567890abcdefghij1234567890";
  assert.equal(redactSensitive(input), "Token is [REDACTED_TOKEN]");
});

test("redactSensitive removes Bearer tokens", () => {
  const input = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.test";
  assert.equal(redactSensitive(input), "Authorization: Bearer [REDACTED]");
});

test("redactSensitive removes password patterns", () => {
  const input = "password=supersecret123";
  assert.equal(redactSensitive(input), "password=[REDACTED]");
});

test("redactSensitive removes Anthropic keys (sk-ant-) (#396)", () => {
  const input = "My Anthropic key is sk-ant-api03-" + "d".repeat(40) + " for prod";
  assert.equal(redactSensitive(input), "My Anthropic key is [REDACTED_API_KEY] for prod");
});

test("redactSensitive removes Azure storage connection strings (#396)", () => {
  const input =
    "conn: DefaultEndpointsProtocol=https;AccountName=mystore;AccountKey=abc123+/xyz==;EndpointSuffix=core.windows.net done";
  assert.equal(redactSensitive(input), "conn: [REDACTED_TOKEN] done");
});

test("redactSensitive removes secret-adjacent key=value pairs (#396)", () => {
  assert.equal(redactSensitive("client_secret=abcdef123456"), "client_secret=[REDACTED]");
  assert.equal(redactSensitive("api_key: 0123456789"), "api_key=[REDACTED]");
  assert.equal(redactSensitive("apikey = hunter2"), "apikey=[REDACTED]");
  assert.equal(redactSensitive("token=mytoken"), "token=[REDACTED]");
});

test("redactSensitive removes JSON-quoted secret pairs (#396)", () => {
  assert.equal(redactSensitive('{"client_secret": "abc123"}'), '{"client_secret=[REDACTED]"}');
  assert.equal(redactSensitive('{"token": "opaque123"}'), '{"token=[REDACTED]"}');
  assert.equal(redactSensitive('access_token=opaque123'), "access_token=[REDACTED]");
});

test("redactSensitive removes Azure SAS tokens and bare AccountKey values (#413)", () => {
  // Full SharedAccessSignature query value (consumed whole, including sig=).
  const sas =
    "SharedAccessSignature=sr=b&sig=FAKEsig%2Fexample123%3D%3D&se=2026-12-01&sv=2021-08-06";
  assert.equal(redactSensitive(sas), "SharedAccessSignature=[REDACTED]");
  // Bare sig= inside a SAS URL.
  const sasUrl =
    "https://exampleaccount.blob.core.windows.net/container?sv=2021-08-06&ss=b&sig=FAKEsig%2Fabc%3D";
  assert.equal(
    redactSensitive(sasUrl),
    "https://exampleaccount.blob.core.windows.net/container?sv=2021-08-06&ss=b&sig=[REDACTED]"
  );
  // Bare AccountKey outside a connection string.
  assert.equal(
    redactSensitive("AccountKey=fakeaccountkeyvalue123"),
    "AccountKey=[REDACTED]"
  );
  assert.equal(
    redactSensitive('"AccountKey": "fakeaccountkeyvalue123"'),
    '"AccountKey=[REDACTED]"'
  );
});

test("redactSensitive does not false-positive on clean URLs or prose (#413)", () => {
  const cleanUrl = "https://example.com/docs/getting-started?theme=dark&page=2";
  assert.equal(redactSensitive(cleanUrl), cleanUrl);
  // Words containing "sig"/"sign" must not trigger the bare sig rule.
  const prose = "The design=clean principle, signal=strong, and Signature: none all hold.";
  assert.equal(redactSensitive(prose), prose);
  assert.equal(redactSensitive("account_name is not a secret key name"), "account_name is not a secret key name");
});

test("redactSensitive leaves ordinary prose unchanged (#396)", () => {
  const input =
    "We discuss tokenization, secrets management, and API design without pasting credentials.";
  assert.equal(redactSensitive(input), input);
  assert.equal(redactSensitive("The secret: do not tell anyone"), "The secret: do not tell anyone");
  assert.equal(redactSensitive("Latency token: 500ms"), "Latency token: 500ms");
});

test("redactSensitive removes GitHub tokens (ghp_ and github_pat_)", () => {
  const classic = "Token ghp_" + "a".repeat(36) + " leaked";
  const fine = "Token github_pat_" + "b".repeat(40) + " leaked";
  assert.equal(redactSensitive(classic), "Token [REDACTED_TOKEN] leaked");
  assert.equal(redactSensitive(fine), "Token [REDACTED_TOKEN] leaked");
});

test("redactSensitive removes GitLab PATs (glpat-)", () => {
  const input = "Token glpat-" + "c".repeat(25) + " leaked";
  assert.equal(redactSensitive(input), "Token [REDACTED_TOKEN] leaked");
});

test("redactSensitive removes JWTs (eyJ...)", () => {
  const jwt =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
    "eyJzdWIiOiIxMjM0NTY3ODkwIn0." +
    "dQw4w9WgXcQY-1aBcDeFgHiJkLmNoPqRsTuVwXyZ2";
  assert.equal(redactSensitive("auth: " + jwt), "auth: [REDACTED_TOKEN]");
});

test("redactSensitive removes base64 secrets with +/= runs", () => {
  const secret = "ab+c/dEf" + "G".repeat(40) + "==";
  assert.equal(redactSensitive("secret " + secret + " end"), "secret [REDACTED_TOKEN] end");
});

test("redactSensitive removes long runs whose special character is mid-run (#395)", () => {
  // Same coverage as the old lookahead form: a +, / or = anywhere inside a
  // 40+ char base64-alphabet run redacts the whole run.
  const midPlus = "Q".repeat(30) + "+" + "Q".repeat(30);
  assert.equal(redactSensitive("x " + midPlus + " y"), "x [REDACTED_TOKEN] y");
  const midSlash = "Q".repeat(20) + "/" + "Q".repeat(20);
  assert.equal(redactSensitive(midSlash), "[REDACTED_TOKEN]");
  const padded = "Q".repeat(40) + "==";
  assert.equal(redactSensitive(padded), "[REDACTED_TOKEN]");
});

test("redactSensitive handles long runs in linear time (#395)", () => {
  // 200 KB pure-alphanumeric run: the old lookahead rescanned the remaining
  // run at every start position (quadratic). The single-pass form must stay
  // fast; the generic 40+ rule still redacts the run.
  const run = "A".repeat(200_000);
  const start = performance.now();
  const output = redactSensitive(run);
  const elapsed = performance.now() - start;
  assert.equal(output, "[REDACTED_TOKEN]");
  assert.ok(elapsed < 1000, `expected linear runtime, got ${elapsed.toFixed(1)}ms for 200 KB`);
});

test("redactSensitive does not redact ordinary words or short identifiers", () => {
  const input = "identifier shortToken123 and normal conversation text";
  assert.equal(redactSensitive(input), input);
});

test("redactSensitive keeps safe text unchanged", () => {
  const input = "Hello world, this is safe content.";
  assert.equal(redactSensitive(input), input);
});

test("redactSensitive handles multiple sensitive values", () => {
  const input = "Key: sk-abc12345678901234567890abcdefghij and password=mysecret";
  assert.equal(redactSensitive(input), "Key: [REDACTED_API_KEY] and password=[REDACTED]");
});

test("formatConversationMarkdown generates correct Markdown", () => {
  const snapshot = makeSnapshot([
    { role: "user", text: "Hello" },
    { role: "assistant", text: "Hi there!" },
  ]);
  const markdown = formatConversationMarkdown(snapshot);

  assert.ok(markdown.startsWith("# Chat Export"));
  assert.ok(markdown.includes(`**Model:** ${MODEL_ID}`));
  assert.ok(markdown.includes(`**Exported:** ${TIMESTAMP}`));
  assert.ok(markdown.includes("## User"));
  assert.ok(markdown.includes("Hello"));
  assert.ok(markdown.includes("## Assistant"));
  assert.ok(markdown.includes("Hi there!"));
  assert.ok(markdown.includes("*Exported by NaN Builders VS Code Extension*"));
});

test("formatConversationMarkdown redacts sensitive text", () => {
  const snapshot = makeSnapshot([
    { role: "user", text: "Use key sk-abc12345678901234567890abcdefghij" },
  ]);
  const markdown = formatConversationMarkdown(snapshot);
  assert.ok(!markdown.includes("sk-abc12345678901234567890abcdefghij"));
  assert.ok(markdown.includes("[REDACTED_API_KEY]"));
});

test("formatConversationMarkdown with empty turns still generates header", () => {
  const snapshot = makeSnapshot([]);
  const markdown = formatConversationMarkdown(snapshot);
  assert.ok(markdown.startsWith("# Chat Export"));
  assert.ok(markdown.includes(`**Model:** ${MODEL_ID}`));
});

test("ConversationRecorder records and retrieves latest snapshot", () => {
  const recorder = new ConversationRecorder();
  const turns: ConversationTurn[] = [
    { role: "user", text: "Test" },
    { role: "assistant", text: "Reply" },
  ];
  recorder.record(MODEL_ID, turns);

  const snapshot = recorder.getLatest();
  assert.ok(snapshot);
  assert.equal(snapshot.modelId, MODEL_ID);
  assert.equal(snapshot.turns.length, 2);
  assert.equal(snapshot.turns[0].text, "Test");
  assert.equal(snapshot.turns[1].text, "Reply");
});

test("ConversationRecorder returns undefined when nothing recorded", () => {
  const recorder = new ConversationRecorder();
  assert.equal(recorder.getLatest(), undefined);
});

test("ConversationRecorder clear removes latest snapshot", () => {
  const recorder = new ConversationRecorder();
  recorder.record(MODEL_ID, [{ role: "user", text: "Test" }]);
  assert.ok(recorder.getLatest());
  recorder.clear();
  assert.equal(recorder.getLatest(), undefined);
});

test("resolveRecordingEnabled is on by default and off when the setting is false", () => {
  assert.equal(DEFAULT_RECORD_CONVERSATIONS, true);
  assert.equal(RECORD_CONVERSATIONS_SETTING, "recordConversations");
  assert.equal(resolveRecordingEnabled(undefined), true);
  assert.equal(resolveRecordingEnabled(true), true);
  assert.equal(resolveRecordingEnabled(false), false);
});

test("resolveRecordingEnabled falls back to the default for non-boolean values", () => {
  assert.equal(resolveRecordingEnabled("false"), true);
  assert.equal(resolveRecordingEnabled(0), true);
  assert.equal(resolveRecordingEnabled(null), true);
});

test("ConversationRecorder overwrites on second record", () => {
  const recorder = new ConversationRecorder();
  const turns1: ConversationTurn[] = [{ role: "user", text: "First" }];
  const turns2: ConversationTurn[] = [{ role: "user", text: "Second" }];
  recorder.record(MODEL_ID, turns1);
  recorder.record(MODEL_ID, turns2);

  const snapshot = recorder.getLatest();
  assert.ok(snapshot);
  assert.equal(snapshot.turns[0].text, "Second");
});

test("ConversationRecorder preserves timestamp from record call", () => {
  const recorder = new ConversationRecorder();
  recorder.record(MODEL_ID, [{ role: "user", text: "Test" }]);
  const snapshot = recorder.getLatest();
  assert.ok(snapshot);
  // ISO timestamps are valid and contain T
  assert.ok(snapshot.timestamp.includes("T"));
});