import assert from "node:assert/strict";
import test from "node:test";
import {
  RequestTimeoutError,
  convertMessages,
  convertTools,
  estimateTokens,
  isImagePart,
  type PlainMessage,
  type PlainTool,
} from "../src/openai/request";

const imagePart = (mimeType = "image/png", bytes = [1, 2, 3]) => ({ mimeType, data: new Uint8Array(bytes) });
const textPart = (value: string) => ({ value });
const toolCallPart = (callId: string, name: string, input: unknown) => ({ callId, name, input });
const toolResultPart = (callId: string, content: readonly unknown[]) => ({ callId, content });

// ---------------------------------------------------------------------------
// Module surface
// ---------------------------------------------------------------------------

test("re-exports the shared token helpers so callers can import from request", () => {
  assert.equal(typeof estimateTokens, "function");
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(isImagePart({ mimeType: "image/png", data: new Uint8Array([1]) }), true);
  assert.equal(isImagePart({ value: "not an image" }), false);
});

// ---------------------------------------------------------------------------
// convertMessages: text handling
// ---------------------------------------------------------------------------

test("converts a single-text user message into a plain string payload", () => {
  const messages: PlainMessage[] = [{ role: "user", content: [textPart("hello")] }];
  const converted = convertMessages(messages, new Map());

  assert.equal(converted.length, 1);
  assert.deepEqual(converted[0], { role: "user", content: "hello" });
});

test("preserves the assistant role for a text-only message", () => {
  const converted = convertMessages([{ role: "assistant", content: [textPart("thinking")] }], new Map());
  assert.deepEqual(converted, [{ role: "assistant", content: "thinking" }]);
});

test("joins multiple text parts into a single concatenated string", () => {
  const converted = convertMessages(
    [{ role: "user", content: [textPart("foo"), textPart("bar"), textPart("baz")] }],
    new Map(),
  );
  assert.deepEqual(converted, [{ role: "user", content: "foobarbaz" }]);
});

test("keeps a mixed text-and-image message as an array of content parts", () => {
  const converted = convertMessages(
    [{ role: "user", content: [textPart("look"), imagePart("image/jpeg")] }],
    new Map(),
  );

  assert.equal(converted.length, 1);
  const content = converted[0].content;
  assert.ok(Array.isArray(content));
  assert.deepEqual(content, [
    { type: "text", text: "look" },
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,AQID" } },
  ]);
});

test("encodes image bytes as a base64 data URL with the declared mime type", () => {
  const converted = convertMessages(
    [{ role: "user", content: [imagePart("image/png", [0xff, 0xd8, 0xff])] }],
    new Map(),
  );
  const url = (converted[0].content as Array<{ image_url: { url: string } }>)[0].image_url.url;

  assert.equal(url, "data:image/png;base64,/9j/");
});

test("drops a message that has no recognized parts", () => {
  const converted = convertMessages([{ role: "user", content: [{ unrelated: true } as unknown] }], new Map());
  assert.deepEqual(converted, []);
});

test("drops a message with empty content", () => {
  const converted = convertMessages([{ role: "user", content: [] }], new Map());
  assert.deepEqual(converted, []);
});

test("ignores non-image data URIs that do not declare an image mime type", () => {
  const converted = convertMessages(
    [{ role: "user", content: [{ mimeType: "application/json", data: new Uint8Array([0]) }] }],
    new Map(),
  );
  assert.deepEqual(converted, []);
});

// ---------------------------------------------------------------------------
// convertMessages: tool calls
// ---------------------------------------------------------------------------

test("converts a tool call into an assistant message with null text content", () => {
  const map = new Map([["lookup", "lookup"]]);
  const converted = convertMessages(
    [{ role: "assistant", content: [toolCallPart("call-1", "lookup", { q: "x" })] }],
    map,
  );

  assert.deepEqual(converted, [
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "call-1", type: "function", function: { name: "lookup", arguments: '{"q":"x"}' } }],
    },
  ]);
});

test("maps a tool name through the sanitized mapping when present", () => {
  const map = new Map([["mcp.server/do thing", "mcp_server_do_thing"]]);
  const converted = convertMessages(
    [{ role: "assistant", content: [toolCallPart("c1", "mcp.server/do thing", {})] }],
    map,
  );
  assert.equal(converted[0].tool_calls?.[0].function.name, "mcp_server_do_thing");
});

test("falls back to sanitizing the name when it is missing from the map", () => {
  const converted = convertMessages(
    [{ role: "assistant", content: [toolCallPart("c1", "read file", { a: 1 })] }],
    new Map(),
  );
  assert.equal(converted[0].tool_calls?.[0].function.name, "read_file");
});

test("serializes an undefined tool-call input as an empty object", () => {
  const converted = convertMessages(
    [{ role: "assistant", content: [toolCallPart("c1", "tool", undefined)] }],
    new Map(),
  );
  assert.equal(converted[0].tool_calls?.[0].function.arguments, "{}");
});

test("keeps preceding text alongside a tool call as the assistant content", () => {
  const converted = convertMessages(
    [{ role: "assistant", content: [textPart("let me "), textPart("check"), toolCallPart("c1", "t", {})] }],
    new Map(),
  );

  assert.equal(converted.length, 1);
  assert.equal(converted[0].role, "assistant");
  assert.equal(converted[0].content, "let me check");
  assert.equal(converted[0].tool_calls?.length, 1);
});

test("emits one assistant message for multiple tool calls and a following tool result", () => {
  const converted = convertMessages(
    [
      {
        role: "assistant",
        content: [toolCallPart("a", "one", {}), toolCallPart("b", "two", {}), toolResultPart("a", [textPart("done")])],
      },
    ],
    new Map(),
  );

  assert.deepEqual(converted, [
    {
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "a", type: "function", function: { name: "one", arguments: "{}" } },
        { id: "b", type: "function", function: { name: "two", arguments: "{}" } },
      ],
    },
    { role: "tool", tool_call_id: "a", content: "done" },
  ]);
});

// ---------------------------------------------------------------------------
// convertMessages: tool results
// ---------------------------------------------------------------------------

test("flattens a string tool result into a plain tool message", () => {
  const converted = convertMessages(
    [{ role: "user", content: [toolResultPart("c1", ["raw output"])] }],
    new Map(),
  );
  assert.deepEqual(converted, [{ role: "tool", tool_call_id: "c1", content: "raw output" }]);
});

test("flattens structured tool results by serializing non-text pieces", () => {
  const converted = convertMessages(
    [{ role: "user", content: [toolResultPart("c1", [textPart("done "), { structured: { ok: true } }])] }],
    new Map(),
  );
  assert.deepEqual(converted, [{ role: "tool", tool_call_id: "c1", content: 'done {"structured":{"ok":true}}' }]);
});

test("emits one tool message per tool result and preserves their order", () => {
  const converted = convertMessages(
    [
      {
        role: "user",
        content: [toolResultPart("first", ["a"]), toolResultPart("second", ["b"])],
      },
    ],
    new Map(),
  );
  assert.deepEqual(converted, [
    { role: "tool", tool_call_id: "first", content: "a" },
    { role: "tool", tool_call_id: "second", content: "b" },
  ]);
});

test("emits a text message after the tool result even without tool calls", () => {
  const converted = convertMessages(
    [{ role: "user", content: [toolResultPart("c1", ["result"]), textPart("ignored?")] }],
    new Map(),
  );
  // textParts is populated but toolCalls is empty, so the text still becomes a message AFTER the tool result.
  assert.deepEqual(converted, [
    { role: "tool", tool_call_id: "c1", content: "result" },
    { role: "user", content: "ignored?" },
  ]);
});

test("processes several messages in order", () => {
  const converted = convertMessages(
    [
      { role: "user", content: [textPart("question")] },
      { role: "assistant", content: [toolCallPart("c1", "search", { q: "x" })] },
      { role: "user", content: [toolResultPart("c1", ["answer"])] },
      { role: "assistant", content: [textPart("final")] },
    ],
    new Map(),
  );
  assert.deepEqual(converted, [
    { role: "user", content: "question" },
    { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "search", arguments: '{"q":"x"}' } }] },
    { role: "tool", tool_call_id: "c1", content: "answer" },
    { role: "assistant", content: "final" },
  ]);
});

test("returns an empty list for an empty conversation", () => {
  assert.deepEqual(convertMessages([], new Map()), []);
});

// ---------------------------------------------------------------------------
// convertTools
// ---------------------------------------------------------------------------

test("returns no definitions and no tool choice for an empty tool list", () => {
  const mapping = convertTools([], false);
  assert.deepEqual(mapping.definitions, []);
  assert.equal(mapping.toolChoice, undefined);
  assert.equal(mapping.originalToSanitized.size, 0);
  assert.equal(mapping.sanitizedToOriginal.size, 0);
});

test("forces a required tool choice even with no tools", () => {
  const mapping = convertTools([], true);
  assert.equal(mapping.toolChoice, "required");
});

test("builds function definitions with sanitized names and sanitized schemas", () => {
  const tools: PlainTool[] = [
    { name: "get weather", description: "fetch", inputSchema: { type: "object", properties: { city: { type: "string" } } } },
  ];
  const mapping = convertTools(tools, false);

  assert.equal(mapping.toolChoice, "auto");
  assert.deepEqual(mapping.definitions, [
    {
      type: "function",
      function: {
        name: "get_weather",
        description: "fetch",
        parameters: { type: "object", properties: { city: { type: "string" } } },
      },
    },
  ]);
});

test("falls back to an empty object schema when a tool has no valid schema", () => {
  const mapping = convertTools([{ name: "plain" }], false);
  assert.deepEqual(mapping.definitions[0].function.parameters, { type: "object", properties: {} });
});

test("reports both name directions and keeps colliding names unique", () => {
  const mapping = convertTools([{ name: "a.b" }, { name: "a/b" }, { name: "a_b" }], true);

  assert.equal(mapping.toolChoice, "required");
  const sanitized = [...mapping.originalToSanitized.values()];
  assert.equal(new Set(sanitized).size, 3);
  for (const name of sanitized) {
    assert.ok(mapping.definitions.some((definition) => definition.function.name === name));
  }
  const originalOfFirst = mapping.sanitizedToOriginal.get(sanitized[0]);
  assert.ok(["a.b", "a/b", "a_b"].includes(originalOfFirst as string));
});

test("omits an undefined description without breaking the definition shape", () => {
  const mapping = convertTools([{ name: "solo" }], false);
  assert.equal(mapping.definitions[0].function.description, undefined);
});

// ---------------------------------------------------------------------------
// RequestTimeoutError
// ---------------------------------------------------------------------------

test("builds an actionable connect timeout message naming the setting", () => {
  const error = new RequestTimeoutError("connect", 45);
  assert.ok(error instanceof Error);
  assert.ok(error instanceof RequestTimeoutError);
  assert.equal(error.name, "RequestTimeoutError");
  assert.equal(error.kind, "connect");
  assert.equal(error.timeoutSeconds, 45);
  assert.match(error.message, /did not send response headers within 45 seconds/);
  assert.match(error.message, /nanBuilders\.connectTimeoutSeconds/);
});

test("builds an actionable stream-idle timeout message naming the setting", () => {
  const error = new RequestTimeoutError("stream-idle", 90);
  assert.equal(error.kind, "stream-idle");
  assert.match(error.message, /no stream data for 90 seconds/);
  assert.match(error.message, /nanBuilders\.streamIdleTimeoutSeconds/);
});
