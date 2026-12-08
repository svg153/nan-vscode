import assert from "node:assert/strict";
import test from "node:test";
import {
  ConversationRecorder,
  ConversationSnapshot,
  DEFAULT_RECORD_CONVERSATIONS,
  formatConversationHtml,
  formatConversationJsonl,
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

test("JSONL export emits one parseable record per turn (#556)", () => {
  const snapshot = makeSnapshot([
    { role: "user", text: "first line\nsecond line" },
    { role: "assistant", text: "reply" },
  ]);

  const lines = formatConversationJsonl(snapshot).split("\n");
  assert.equal(lines.length, 2, "a multi-line message must not add a record");
  const records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.deepEqual(
    records.map((record) => record.role),
    ["user", "assistant"],
  );
  assert.equal(records[0]?.text, "first line\nsecond line");
  assert.equal(records[0]?.model, MODEL_ID);
  // Falls back to the snapshot timestamp when the turn has none.
  assert.equal(records[0]?.at, TIMESTAMP);
  // Token counts are omitted rather than emitted as undefined/null.
  assert.equal("promptTokens" in records[0]!, false);
});

test("JSONL export includes usable token counts and per-turn timestamps (#556)", () => {
  const snapshot = makeSnapshot([
    { role: "assistant", text: "hi", at: "2025-06-15T12:00:05.000Z", promptTokens: 12, completionTokens: 3 },
    { role: "assistant", text: "bad", promptTokens: -1, completionTokens: Number.NaN },
  ]);

  const records = formatConversationJsonl(snapshot)
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(records[0]?.promptTokens, 12);
  assert.equal(records[0]?.completionTokens, 3);
  assert.equal(records[0]?.at, "2025-06-15T12:00:05.000Z");
  assert.equal("promptTokens" in records[1]!, false);
  assert.equal("completionTokens" in records[1]!, false);
});

test("JSONL export redacts secrets exactly like the Markdown surface (#556)", () => {
  const secret = "sk-" + "a".repeat(48);
  const snapshot = makeSnapshot([
    { role: "user", text: `here is my key ${secret} please use it` },
    { role: "assistant", text: 'password = "hunter2 with space"' },
  ]);

  const jsonl = formatConversationJsonl(snapshot);
  const markdown = formatConversationMarkdown(snapshot);
  assert.equal(jsonl.includes(secret), false);
  assert.equal(jsonl.includes("hunter2"), false);
  // Same redaction pipeline: whatever the Markdown redacts, the JSONL redacts too.
  assert.equal(markdown.includes(secret), false);
  for (const line of jsonl.split("\n")) {
    assert.doesNotThrow(() => JSON.parse(line));
  }
  const first = JSON.parse(jsonl.split("\n")[0]!) as { text: string };
  assert.match(first.text, /\[REDACTED/);
});

test("JSONL export of an empty conversation is an empty file (#556)", () => {
  assert.equal(formatConversationJsonl(makeSnapshot([])), "");
});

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

test("redactSensitive removes full quoted multi-word secret values (#430)", () => {
  assert.equal(
    redactSensitive('{"password": "hunter2 with space"}'),
    '{"password=[REDACTED]"}'
  );
  assert.equal(
    redactSensitive('{"api_key": "abc def,ghi. jkl"}'),
    '{"api_key=[REDACTED]"}'
  );
  assert.equal(redactSensitive('{"token": "first second"}'), '{"token=[REDACTED]"}');
  assert.equal(redactSensitive('{"secret": "a b c"}'), '{"secret=[REDACTED]"}');
  // Unquoted key with quoted value (Markdown export shape).
  assert.equal(redactSensitive('password = "my real pass"'), 'password=[REDACTED]');
});

test("redactSensitive keeps single-word and already-redacted values stable (#430)", () => {
  // Regression: single-word quoted values behave as before (#396 shape).
  assert.equal(redactSensitive('{"password": "hunter2"}'), '{"password=[REDACTED]"}');
  // Already-redacted values stay redacted (no double-marking, no leak).
  assert.equal(redactSensitive('{"password": "[REDACTED]"}'), '{"password": "[REDACTED]"}');
  assert.equal(redactSensitive('password=[REDACTED]'), "password=[REDACTED]");
});

test("redactSensitive does not let secrets survive after a literal [REDACTED] marker (#449)", () => {
  // Acceptance criterion: a secret following a marker is redacted in exports.
  const exported = redactSensitive("token=[REDACTED] sk-FAKE1234567890abcdef");
  assert.ok(!exported.includes("sk-FAKE1234567890abcdef"));
  // Glued value: the marker must not shield the rest of the value.
  assert.equal(redactSensitive("token=[REDACTED]hunter2"), "token=[REDACTED]");
  // Space-separated secret after the marker (markerSkip used to leak it).
  assert.equal(redactSensitive("password=[REDACTED] hunter2"), "password=[REDACTED]");
  assert.equal(redactSensitive("api_key=[REDACTED] abcdef123456"), "api_key=[REDACTED]");
  // JSON-quoted shape.
  assert.equal(
    redactSensitive('{"password": "[REDACTED] hunter2"}'),
    '{"password=[REDACTED]"}'
  );
  // Bare markers stay stable (no double-marking).
  assert.equal(redactSensitive("password=[REDACTED]"), "password=[REDACTED]");
});

test("redactSensitive marker-trail guard: newline, multi-token, brackets, colon form (#449 review)", () => {
  // (a) The guard separator must not cross newlines: trailing prose on the
  // next line survives untouched.
  const multiline = "api_key=[REDACTED]\nThe remaining text mentions the key";
  assert.equal(redactSensitive(multiline), multiline);
  // (b) Multi-token secrets after the marker are fully collapsed.
  assert.equal(
    redactSensitive("password=[REDACTED] hunter2 more words"),
    "password=[REDACTED]"
  );
  // (c) Secret fragments containing bracket characters are covered.
  assert.equal(
    redactSensitive("password=[REDACTED] pass[word]"),
    "password=[REDACTED]"
  );
  // (d) Colon form for generic keywords (secret/token) is covered too.
  assert.equal(redactSensitive("token: [REDACTED] hunter2"), "token=[REDACTED]");
  assert.equal(redactSensitive("secret: [REDACTED] x"), "secret=[REDACTED]");
  assert.equal(
    redactSensitive('token: "[REDACTED] hunter2"'),
    'token=[REDACTED]"'
  );
  // Chains of already-applied markers collapse to a single marker.
  assert.equal(
    redactSensitive("api_key=[REDACTED_TOKEN] [REDACTED_TOKEN]"),
    "api_key=[REDACTED]"
  );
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

test("redactSensitive withholds URL userinfo and keeps scheme and host", () => {
  assert.equal(redactSensitive("https://user:pass@db.example.com/mydb"), "https://[REDACTED]@db.example.com/mydb");
  assert.equal(
    redactSensitive("postgres://admin:s3cr3t@10.0.0.5:5432/app"),
    "postgres://[REDACTED]@10.0.0.5:5432/app",
  );
  assert.equal(
    redactSensitive("redis://default:hunter2@cache.example.com:6379"),
    "redis://[REDACTED]@cache.example.com:6379",
  );
});

test("redactSensitive redacts URL credential params without eating the rest of the query", () => {
  assert.equal(
    redactSensitive("https://api.example.com/v1?api_key=abcdef123456&model=gpt"),
    "https://api.example.com/v1?api_key=[REDACTED]&model=gpt",
  );
  assert.equal(
    redactSensitive("https://api.example.com/v1?key=abcdef123456&token=zzz999&page=2"),
    "https://api.example.com/v1?key=[REDACTED]&token=[REDACTED]&page=2",
  );
  assert.equal(
    redactSensitive("https://host/callback#access_token=abcdef123456"),
    "https://host/callback#access_token=[REDACTED]",
  );
  assert.equal(
    redactSensitive("https://host/path?secret=Abc12345&page=2"),
    "https://host/path?secret=[REDACTED]&page=2",
  );
});

test("redactSensitive redacts always-credential URL params whatever their value shape", () => {
  // None of these keywords is in the strict \`=\` list, so only the URL rule can catch them.
  assert.equal(redactSensitive("https://host/?authorization=abc"), "https://host/?authorization=[REDACTED]");
  assert.equal(redactSensitive("https://host/?signature=xyz"), "https://host/?signature=[REDACTED]");
  assert.equal(redactSensitive("https://host/?bearer=x"), "https://host/?bearer=[REDACTED]");
  assert.equal(redactSensitive("https://host/?id_token=abc&ext=1"), "https://host/?id_token=[REDACTED]&ext=1");
});

test("redactSensitive keeps & and # inside non-URL credential values", () => {
  // The URL rules bound query values at & and #; prose values must stay whole,
  // otherwise the tail of a password leaks (`abc&def` must not become `abc`).
  assert.equal(redactSensitive("password = abc&def more text"), "password=[REDACTED] more text");
  assert.equal(redactSensitive("token = mytoken#fragment"), "token=[REDACTED]");
  assert.equal(redactSensitive("secret = mysecret&more"), "secret=[REDACTED]");
});

test("redactSensitive redacts the full strict-key set inside URL query strings", () => {
  for (const [line, expected] of [
    ["https://host/?pwd=abc&x=1", "https://host/?pwd=[REDACTED]&x=1"],
    ["https://host/?access_key=abc&x=1", "https://host/?access_key=[REDACTED]&x=1"],
    ["https://host/?secret_key=abc&x=1", "https://host/?secret_key=[REDACTED]&x=1"],
    ["https://host/?private_key=abc&x=1", "https://host/?private_key=[REDACTED]&x=1"],
    ["https://host/?auth_token=abc&x=1", "https://host/?auth_token=[REDACTED]&x=1"],
  ]) {
    assert.equal(redactSensitive(line), expected);
  }
});

test("redactSensitive shape-gates generic URL params so documentation URLs stay readable", () => {
  assert.equal(
    redactSensitive("https://api.example.com/v1?key=AIzaSyB1234567890abcdefg"),
    "https://api.example.com/v1?key=[REDACTED]",
  );
  assert.equal(redactSensitive("https://host/hook?sig=a9f8e7d6c5b4"), "https://host/hook?sig=[REDACTED]");
  // Short and prose-shaped values are not credentials.
  assert.equal(redactSensitive("https://example.com?key=value"), "https://example.com?key=value");
  assert.equal(redactSensitive("https://example.com?auth=on"), "https://example.com?auth=on");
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
    "https://exampleaccount.blob.core.windows.net/container?sv=2021-08-06&ss=b&sig=[REDACTED]",
  );
  // Bare AccountKey outside a connection string.
  assert.equal(
    redactSensitive("AccountKey=fakeaccountkeyvalue123"),
    "AccountKey=[REDACTED]",
  );
  assert.equal(
    redactSensitive('"AccountKey": "fakeaccountkeyvalue123"'),
    '"AccountKey=[REDACTED]"',
  );
});

test("redactSensitive does not false-positive on SAS-adjacent prose (#413)", () => {
  const cleanUrl = "https://example.com/docs/getting-started?theme=dark&page=2";
  assert.equal(redactSensitive(cleanUrl), cleanUrl);
  // Words containing "sig"/"sign" must not trigger the bare sig rule.
  const prose = "The design=clean principle, signal=strong, and Signature: none all hold.";
  assert.equal(redactSensitive(prose), prose);
  assert.equal(
    redactSensitive("account_name is not a secret key name"),
    "account_name is not a secret key name",
  );
});

test("redactSensitive leaves benign URLs and prose untouched", () => {
  for (const line of [
    "https://api.nan.builders/v1/models",
    "https://github.com/svg153/nan-vscode/pull/491",
    "https://example.com/search?q=hello+world&page=2",
    "https://example.com/docs#getting-started",
    "Explore https://example.com/user@example.com",
    "See the table at https://example.com?ref=token",
    "https://example.com/path?filter=key%3Dvalue",
    "Latency token: 500ms",
    "The secret: nothing to see",
  ]) {
    assert.equal(redactSensitive(line), line);
  }
});

test("redactSensitive applies the V2 shape gate to marker-less quoted values (#502)", () => {
  // Secret-shaped: >= 8 chars and vendor prefix or mixed letter+digit.
  assert.equal(redactSensitive('token: "Tr0ub4dour&3"'), "token=[REDACTED]");
  assert.equal(redactSensitive('secret: "Abc12345xyz"'), "secret=[REDACTED]");
  assert.equal(redactSensitive('session token: "u8Hx2kQw9pLm"'), "session token=[REDACTED]");

  // Shape-undetectable, prose, a URL, and the marker itself stay untouched.
  assert.equal(redactSensitive('token: "hunter2"'), 'token: "hunter2"');
  assert.equal(redactSensitive('Set token: "enabled" in the config.'), 'Set token: "enabled" in the config.');
  assert.equal(redactSensitive('The secret: "top secret sauce" is a phrase.'), 'The secret: "top secret sauce" is a phrase.');
  assert.equal(redactSensitive('token: "https://example.com/x"'), 'token: "https://example.com/x"');
  assert.equal(redactSensitive('token: "[REDACTED]"'), 'token: "[REDACTED]"');
});

test("redactSensitive no longer leaves a dangling closing quote on strict keys (#502)", () => {
  assert.equal(
    redactSensitive('api_key: "not-a-real-80char-key-value-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"'),
    "api_key=[REDACTED]",
  );
  assert.equal(redactSensitive('password = "my real pass"'), "password=[REDACTED]");
});

test("formatConversationHtml generates a self-contained HTML document (#471)", () => {
  const snapshot = makeSnapshot([
    { role: "user", text: "Hello" },
    { role: "assistant", text: "Hi there" },
  ]);
  const html = formatConversationHtml(snapshot);
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  // Styles are embedded inline; no external resources of any kind.
  assert.ok(html.includes("<style>"));
  assert.ok(!/<link\b/i.test(html));
  assert.ok(!/<script\b/i.test(html));
  assert.ok(!/https?:\/\//.test(html));
  assert.ok(!/\s(?:src|href)\s*=/i.test(html));
  assert.ok(html.includes("Hello"));
  assert.ok(html.includes("Hi there"));
  assert.ok(html.includes(MODEL_ID));
});

test("formatConversationHtml escapes conversation content (XSS-safe) (#471)", () => {
  const snapshot = makeSnapshot([
    { role: "user", text: "<script>alert('xss')</script><img src=x onerror=alert(1)>" },
  ]);
  const html = formatConversationHtml(snapshot);
  assert.ok(!/<script>/i.test(html));
  assert.ok(!/<img\b/i.test(html));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

test("formatConversationHtml redacts secrets before writing (#471)", () => {
  const snapshot = makeSnapshot([
    { role: "user", text: "Use key sk-proj-abc12345678901234567890abcdefghij please" },
    { role: "assistant", text: "token=hunter2secretvalue works" },
  ]);
  const html = formatConversationHtml(snapshot);
  assert.ok(html.includes("[REDACTED_API_KEY]"));
  assert.ok(html.includes("token=[REDACTED]"));
  assert.ok(!html.includes("sk-proj-abc12345678901234567890abcdefghij"));
  assert.ok(!html.includes("hunter2secretvalue"));
});

test("formatConversationHtml with empty turns still renders header (#471)", () => {
  const html = formatConversationHtml(makeSnapshot([]));
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes(MODEL_ID));
});

// Tokens are built at runtime so the fixtures never look like real credentials
// to repository secret scanning (#548).
test("redactSensitive covers bare Slack and Google API keys (#548)", () => {
  const slack = "here is " + "xoxb-" + "0".repeat(10) + "-" + "0".repeat(13) + "-" + "a".repeat(26);
  const google = "key " + "AIza" + "0".repeat(35);
  assert.equal(redactSensitive(slack).includes("xoxb-0000000000"), false);
  assert.equal(redactSensitive(google).includes("AIza0000000000"), false);
  assert.match(redactSensitive(slack), /\[REDACTED_TOKEN\]/);
  assert.match(redactSensitive(google), /\[REDACTED_TOKEN\]/);
});

test("redactSensitive leaves ordinary words around the xox/AIza prefixes alone (#548)", () => {
  const prose = "the xoxo sign and AIza alone are ordinary text";
  assert.equal(redactSensitive(prose), prose);
});
