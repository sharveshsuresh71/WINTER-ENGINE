// The versioned message protocol shared by the main thread and the browser script Worker. Everything
// tested here is the pure boundary logic: validation, deep-copying, size accounting and diagnostic
// shaping. The Worker itself needs a browser; this file proves the contract both sides rely on.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SCRIPT_SANDBOX_VERSION, DEFAULT_RUN_TIMEOUT_MS, MAX_RUN_TIMEOUT_MS, DEFAULT_MAX_RESULT_BYTES, MAX_STACK_LINES,
  isPhase, clampTimeout, normalizeLimit, nextRequestId, createRunRequest, createResultResponse,
  deepCopy, encodeMessage, decodeMessage, utf8ByteLength, jsonSizeBytes, truncateStack, errorToParts, makeDiagnostic,
} from "../dist/game/runtime/script-sandbox-protocol.js";

const runPayload = (over = {}) => ({
  scriptId: "hero", source: "function update() {}", phase: "update",
  timeoutMs: DEFAULT_RUN_TIMEOUT_MS, maxResultBytes: DEFAULT_MAX_RESULT_BYTES, time: 0, ...over,
});

test("the protocol version is pinned and both request and response carry it", () => {
  assert.equal(SCRIPT_SANDBOX_VERSION, 1);
  const req = createRunRequest(7, runPayload());
  const res = createResultResponse(7, { ok: true });
  assert.equal(req.v, SCRIPT_SANDBOX_VERSION);
  assert.equal(req.kind, "run");
  assert.equal(req.id, 7);
  assert.equal(res.v, SCRIPT_SANDBOX_VERSION);
  assert.equal(res.kind, "result");
  assert.equal(res.id, 7);
});

test("request ids are monotonic so a response can be correlated with its request", () => {
  const ids = [nextRequestId(), nextRequestId(), nextRequestId()];
  assert.ok(ids[1] > ids[0] && ids[2] > ids[1], `ids must increase, got ${ids.join(",")}`);
});

test("clampTimeout keeps the budget inside its bounds and defaults on nonsense", () => {
  assert.equal(clampTimeout(undefined), DEFAULT_RUN_TIMEOUT_MS);
  assert.equal(clampTimeout(null), DEFAULT_RUN_TIMEOUT_MS);
  assert.equal(clampTimeout("500"), DEFAULT_RUN_TIMEOUT_MS, "a string is not a budget");
  assert.equal(clampTimeout(Number.NaN), DEFAULT_RUN_TIMEOUT_MS);
  assert.equal(clampTimeout(Number.POSITIVE_INFINITY), DEFAULT_RUN_TIMEOUT_MS);
  assert.equal(clampTimeout(0), 1, "a zero budget is raised to 1 ms rather than disabling the timeout");
  assert.equal(clampTimeout(-5), 1);
  assert.equal(clampTimeout(250.7), 250, "floored to whole milliseconds");
  assert.equal(clampTimeout(99_999), MAX_RUN_TIMEOUT_MS, "capped");
});

test("normalizeLimit keeps a byte limit a positive integer", () => {
  assert.equal(normalizeLimit(1024, DEFAULT_MAX_RESULT_BYTES), 1024);
  assert.equal(normalizeLimit(100.9, DEFAULT_MAX_RESULT_BYTES), 100);
  assert.equal(normalizeLimit(0, DEFAULT_MAX_RESULT_BYTES), DEFAULT_MAX_RESULT_BYTES);
  assert.equal(normalizeLimit(-1, DEFAULT_MAX_RESULT_BYTES), DEFAULT_MAX_RESULT_BYTES);
  assert.equal(normalizeLimit(undefined, DEFAULT_MAX_RESULT_BYTES), DEFAULT_MAX_RESULT_BYTES);
  assert.equal(normalizeLimit("big", DEFAULT_MAX_RESULT_BYTES), DEFAULT_MAX_RESULT_BYTES);
});

test("isPhase accepts only the five real script phases", () => {
  for (const p of ["compile", "start", "update", "event", "stop"]) assert.equal(isPhase(p), true, p);
  assert.equal(isPhase("pause"), false);
  assert.equal(isPhase(""), false);
  assert.equal(isPhase(7), false);
  assert.equal(isPhase(undefined), false);
});

test("deepCopy severs the link to the source, so a mutation on one side is invisible on the other", () => {
  const source = { a: [1, 2, { b: 3 }] };
  const copy = deepCopy(source);
  assert.deepEqual(copy, source);
  copy.a[2].b = 99;
  assert.equal(source.a[2].b, 3, "the source is untouched");
  assert.notEqual(copy.a, source.a, "the array is a new object, not a shared reference");
});

test("encodeMessage copies a message so no live reference crosses the boundary", () => {
  const message = createRunRequest(1, runPayload({ api: { nested: { value: 1 } } }));
  const encoded = encodeMessage(message);
  assert.deepEqual(encoded, message);
  assert.notEqual(encoded.payload, message.payload);
  encoded.payload.api.nested.value = 2;
  assert.equal(message.payload.api.nested.value, 1);
});

test("a valid run request decodes", () => {
  const req = createRunRequest(3, runPayload());
  const result = decodeMessage(req);
  assert.equal(result.ok, true);
  assert.equal(result.message.id, 3);
});

test("a valid result decodes, and a failed result must carry an error message", () => {
  assert.equal(decodeMessage(createResultResponse(4, { ok: true, value: null })).ok, true);
  const failed = decodeMessage(createResultResponse(5, { ok: false, error: { code: "timeout", message: "ran out of time" } }));
  assert.equal(failed.ok, true);
  const bad = decodeMessage({ v: SCRIPT_SANDBOX_VERSION, id: 6, kind: "result", payload: { ok: false } });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /error with a message/);
});

test("an unsupported protocol version is refused, and the request id is still recovered", () => {
  const result = decodeMessage({ v: 999, id: 12, kind: "run", payload: runPayload() });
  assert.equal(result.ok, false);
  assert.match(result.reason, /unsupported protocol version 999/);
  assert.equal(result.id, 12, "the caller can still answer the mismatch instead of letting it time out");
});

test("a message that is not a plain object is refused", () => {
  for (const bad of [null, undefined, 7, "run", [], [{ v: 1 }]]) {
    const r = decodeMessage(bad);
    assert.equal(r.ok, false);
    assert.equal(r.id, null);
  }
});

test("a non-integer or negative request id is refused", () => {
  for (const id of [-1, 1.5, "3", null, undefined]) {
    const r = decodeMessage({ v: SCRIPT_SANDBOX_VERSION, id, kind: "run", payload: runPayload() });
    assert.equal(r.ok, false, `id ${String(id)} must be refused`);
    assert.match(r.reason, /request id/);
  }
});

test("a run payload missing a required field is refused", () => {
  const cases = [
    { scriptId: "" }, { source: 7 }, { phase: "pause" }, { timeoutMs: "fast" },
    { maxResultBytes: null }, { time: undefined },
  ];
  for (const over of cases) {
    const r = decodeMessage({ v: SCRIPT_SANDBOX_VERSION, id: 1, kind: "run", payload: runPayload(over) });
    assert.equal(r.ok, false, `${JSON.stringify(over)} must be refused`);
    assert.match(r.reason, /missing required fields/);
  }
  const noPayload = decodeMessage({ v: SCRIPT_SANDBOX_VERSION, id: 1, kind: "run" });
  assert.equal(noPayload.ok, false);
});

test("an unknown request kind is refused", () => {
  const r = decodeMessage({ v: SCRIPT_SANDBOX_VERSION, id: 1, kind: "explode", payload: {} });
  assert.equal(r.ok, false);
  assert.match(r.reason, /unknown request kind explode/);
});

test("utf8ByteLength counts UTF-8 bytes, not characters", () => {
  assert.equal(utf8ByteLength(""), 0);
  assert.equal(utf8ByteLength("abc"), 3);
  assert.equal(utf8ByteLength("é"), 2, "e-acute is two bytes");
  assert.equal(utf8ByteLength("€"), 3);
  assert.equal(utf8ByteLength("🙂"), 4, "an astral plane emoji is a surrogate pair, four bytes");
  // The fallback path (used where TextEncoder is absent) must agree with the real encoder.
  const samples = ["plain ascii", "héllo wörld", "日本語のテキスト", "🙂🙃🚀", ""];
  for (const s of samples) {
    const expected = new TextEncoder().encode(s).length;
    assert.equal(utf8ByteLength(s), expected, `mismatch for ${JSON.stringify(s)}`);
  }
});

test("jsonSizeBytes measures a value and reports what cannot cross at all", () => {
  const ok = jsonSizeBytes({ a: 1 });
  assert.equal(ok.ok, true);
  assert.equal(ok.bytes, new TextEncoder().encode(JSON.stringify({ a: 1 })).length);
  assert.equal(jsonSizeBytes(undefined).ok, false, "undefined has no JSON representation");
  assert.equal(jsonSizeBytes(() => 1).ok, false, "a function cannot cross the boundary");
  const circular = {};
  circular.self = circular;
  const bad = jsonSizeBytes(circular);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /not JSON-serialisable/);
});

test("truncateStack keeps only the first lines, matching what the runtime records", () => {
  const stack = Array.from({ length: 20 }, (_, i) => `    at line ${i}`).join("\n");
  const cut = truncateStack(stack);
  assert.equal(cut.split("\n").length, MAX_STACK_LINES);
  assert.equal(cut.split("\n")[0], "    at line 0");
  assert.equal(truncateStack("one line"), "one line");
});

test("errorToParts handles real, cross-realm and non-object errors", () => {
  const err = new Error("boom");
  const parts = errorToParts(err);
  assert.equal(parts.message, "boom");
  assert.ok(parts.stack.split("\n").length <= MAX_STACK_LINES);

  // An error raised inside a Worker or a vm context is not instanceof Error on this side, so the
  // extraction must be duck-typed rather than type-checked.
  const crossRealm = { message: "from the worker", stack: "Error: from the worker\n    at a\n    at b" };
  const duck = errorToParts(crossRealm);
  assert.equal(duck.message, "from the worker");
  assert.equal(duck.stack.split("\n").length, 3);

  assert.equal(errorToParts("just a string").message, "just a string");
  assert.equal(errorToParts(null).message, "null");
  assert.equal(errorToParts(42).message, "42");
  assert.equal(errorToParts({}).message, "[object Object]", "an object with no message still yields text");
});

test("makeDiagnostic builds exactly the shape RuntimeScriptSystem records", () => {
  const d = makeDiagnostic({ scriptId: "hero", phase: "update", message: "boom", time: 12.5 });
  assert.deepEqual(Object.keys(d).sort(), ["message", "phase", "scriptId", "time"]);
  assert.equal(d.scriptId, "hero");
  assert.equal(d.phase, "update");
  assert.equal(d.message, "boom");
  assert.equal(d.time, 12.5);
  assert.equal("stack" in d, false, "no stack field when there is no stack");

  const long = Array.from({ length: 20 }, (_, i) => `    at line ${i}`).join("\n");
  const withStack = makeDiagnostic({ scriptId: "hero", phase: "compile", message: "bad", stack: long, time: 0 });
  assert.equal(withStack.stack.split("\n").length, MAX_STACK_LINES, "the stack is truncated to the recorded length");
});

test("a diagnostic round-trips through the protocol unchanged", () => {
  const diagnostic = makeDiagnostic({ scriptId: "hero", phase: "event", message: "kaboom", stack: "Error: kaboom\n    at x", time: 3 });
  const response = createResultResponse(9, { ok: false, error: { code: "script-error", message: diagnostic.message, stack: diagnostic.stack } });
  const decoded = decodeMessage(response);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.message.payload.error.code, "script-error");
  assert.equal(decoded.message.payload.error.message, "kaboom");
});
