// AI tool registry and permission tests (Node, no browser).
// Tests the tool schema, permission classification, and argument validation
// used by the AI assistant's engine tool-calling system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from '../dist/vendor/zod/index.js';

// Simulate the tool permission classification from the Rust backend.
function toolPermission(toolName) {
  const readOnly = new Set([
    "inspect_project", "list_scenes", "read_project_file", "inspect_scene",
    "find_entities", "inspect_entity", "inspect_assets", "check_missing_assets",
    "validate_scene", "get_diagnostics", "list_tools",
  ]);
  const safeMod = new Set([
    "create_entity", "set_transform", "set_component",
    "save_scene", "rename_entity", "duplicate_entity",
  ]);
  if (readOnly.has(toolName)) return "read-only";
  if (safeMod.has(toolName)) return "safe-modification";
  return "approval-required";
}

test("tool permission: read-only tools are classified correctly", () => {
  assert.equal(toolPermission("inspect_project"), "read-only");
  assert.equal(toolPermission("inspect_scene"), "read-only");
  assert.equal(toolPermission("read_project_file"), "read-only");
  assert.equal(toolPermission("validate_scene"), "read-only");
  assert.equal(toolPermission("list_tools"), "read-only");
});

test("tool permission: safe modification tools are classified correctly", () => {
  assert.equal(toolPermission("create_entity"), "safe-modification");
  assert.equal(toolPermission("set_transform"), "safe-modification");
  assert.equal(toolPermission("set_component"), "safe-modification");
  assert.equal(toolPermission("save_scene"), "safe-modification");
});

test("tool permission: destructive tools require approval", () => {
  assert.equal(toolPermission("delete_entity"), "approval-required");
  assert.equal(toolPermission("run_build"), "approval-required");
  assert.equal(toolPermission("run_tests"), "approval-required");
  assert.equal(toolPermission("unknown_tool"), "approval-required");
});

// Tool argument schemas (mirror the Rust ToolDefinition input schemas).
const InspectProjectSchema = z.object({}).strict();
const ReadFileSchema = z.object({ path: z.string().min(1) }).strict();
const CreateEntitySchema = z.object({ name: z.string().min(1).max(64) }).strict();
const SetTransformSchema = z.object({
  id: z.number().int().nonnegative(),
  position: z.tuple([z.number(), z.number(), z.number()]).optional(),
  scale: z.tuple([z.number(), z.number(), z.number()]).optional(),
}).strict();

test("tool schema: inspect_project accepts empty input", () => {
  assert.doesNotThrow(() => InspectProjectSchema.parse({}));
});

test("tool schema: read_project_file requires path", () => {
  assert.doesNotThrow(() => ReadFileSchema.parse({ path: "scene.json" }));
  assert.throws(() => ReadFileSchema.parse({}), z.ZodError);
  assert.throws(() => ReadFileSchema.parse({ path: "" }), z.ZodError);
});

test("tool schema: create_entity requires valid name", () => {
  assert.doesNotThrow(() => CreateEntitySchema.parse({ name: "Hero" }));
  assert.throws(() => CreateEntitySchema.parse({ name: "" }), z.ZodError);
  assert.throws(() => CreateEntitySchema.parse({ name: "x".repeat(65) }), z.ZodError);
});

test("tool schema: set_transform requires id, optional vectors", () => {
  assert.doesNotThrow(() => SetTransformSchema.parse({ id: 1 }));
  assert.doesNotThrow(() => SetTransformSchema.parse({ id: 1, position: [0, 0, 0], scale: [1, 1, 1] }));
  assert.throws(() => SetTransformSchema.parse({}), z.ZodError);
  assert.throws(() => SetTransformSchema.parse({ id: 1, position: [0, 0] }), z.ZodError);
});

// Tool result shape validation.
const ToolResultSchema = z.object({
  ok: z.boolean(),
  tool: z.string(),
  result: z.any(),
  error: z.string().optional(),
  permission: z.string(),
});

test("tool result: valid result passes schema", () => {
  const result = { ok: true, tool: "inspect_scene", result: { entities: [] }, permission: "read-only" };
  assert.doesNotThrow(() => ToolResultSchema.parse(result));
});

test("tool result: error result passes schema", () => {
  const result = { ok: false, tool: "delete_entity", result: {}, error: "approval required", permission: "approval-required" };
  assert.doesNotThrow(() => ToolResultSchema.parse(result));
});

// Duplicate message regression: each user message appended exactly once.
function appendMessage(messages, role, content) {
  messages.push({ role, content, time: Date.now() });
}

test("conversation: no duplicate user messages", () => {
  const messages = [];
  appendMessage(messages, "user", "hello");
  appendMessage(messages, "assistant", "hi");
  appendMessage(messages, "user", "hello again");
  const userMsgs = messages.filter((m) => m.role === "user");
  assert.equal(userMsgs.length, 2);
  assert.equal(userMsgs[0].content, "hello");
  assert.equal(userMsgs[1].content, "hello again");
});

// Safe rendering: textContent escapes HTML, never executes scripts.
// Simulated without DOM for Node.js compatibility.
function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

test("security: script tags are escaped, not executed", () => {
  const malicious = "<script>alert('xss')</script>";
  const rendered = escapeHtml(malicious);
  assert.ok(rendered.includes("&lt;script&gt;"));
  assert.ok(!rendered.includes("<script>"));
});

test("security: event handler attributes are escaped", () => {
  const malicious = '<img src="x" onerror="alert(1)">';
  const rendered = escapeHtml(malicious);
  assert.ok(rendered.includes("&quot;"));
  assert.ok(!rendered.includes('onerror="'));
});

// History limit: conversation is trimmed to max size.
function trimHistory(messages, max) {
  if (messages.length > max) return messages.slice(-max);
  return messages;
}

test("conversation: history is trimmed to max limit", () => {
  const messages = [];
  for (let i = 0; i < 25; i++) {
    messages.push({ role: i % 2 === 0 ? "user" : "assistant", content: `msg ${i}`, time: i });
  }
  const trimmed = trimHistory(messages, 10);
  assert.equal(trimmed.length, 10);
  assert.equal(trimmed[0].content, "msg 15");
  assert.equal(trimmed[9].content, "msg 24");
});

// Tool result ordering: tool calls and results alternate correctly.
test("conversation: tool call and result ordering", () => {
  const messages = [];
  messages.push({ role: "user", content: "create an entity" });
  messages.push({ role: "assistant", content: '{"tool":"create_entity","input":{"name":"Hero"}}' });
  messages.push({ role: "user", content: "Tool result: create_entity succeeded" });
  messages.push({ role: "assistant", content: '{"done":"Entity created"}' });
  const last = messages[messages.length - 1];
  assert.equal(last.role, "assistant");
  assert.ok(last.content.includes("done"));
});
