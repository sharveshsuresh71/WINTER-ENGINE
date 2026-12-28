// Config generators and diagnostics for Claude Desktop and OpenCode. Pure JSON checks; no client is launched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { claudeDesktopConfig, openCodeConfig, diagnoseConfig } from "../dist/ai/client-config.js";

const spec = { command: "/usr/bin/node", args: ["/opt/winter/bin/winter.js", "mcp"] };

test("the Claude Desktop config it generates is valid and diagnoses clean", () => {
  const text = claudeDesktopConfig(spec);
  assert.equal(JSON.parse(text).mcpServers["winter-engine"].command, "/usr/bin/node");
  assert.deepEqual(diagnoseConfig(text, "claude-desktop", { fileExists: () => true }).problems, []);
});

test("the OpenCode config it generates is valid and diagnoses clean", () => {
  const text = openCodeConfig(spec);
  const doc = JSON.parse(text);
  assert.deepEqual(doc.mcp["winter-engine"].command, ["/usr/bin/node", "/opt/winter/bin/winter.js", "mcp"]);
  assert.deepEqual(diagnoseConfig(text, "opencode", { fileExists: () => true }).problems, []);
});

test("diagnosis catches invalid JSON", () => {
  const d = diagnoseConfig("{not json", "claude-desktop");
  assert.equal(d.ok, false);
  assert.match(d.problems[0], /not valid JSON/);
});

test("diagnosis catches a missing server entry", () => {
  const d = diagnoseConfig(JSON.stringify({ mcpServers: {} }), "claude-desktop");
  assert.match(d.problems.join(" "), /no mcpServers entry/);
});

test("diagnosis catches a server program that does not exist on disk", () => {
  const d = diagnoseConfig(claudeDesktopConfig(spec), "claude-desktop", { fileExists: () => false });
  assert.match(d.problems.join(" "), /does not exist/);
});

test("diagnosis catches a disabled OpenCode entry and a server with no arguments", () => {
  const disabled = JSON.stringify({ mcp: { "winter-engine": { type: "local", command: ["node", "x.js"], enabled: false } } });
  assert.match(diagnoseConfig(disabled, "opencode").problems.join(" "), /disabled/);
  const noArgs = JSON.stringify({ mcpServers: { "winter-engine": { command: "node", args: [] } } });
  assert.match(diagnoseConfig(noArgs, "claude-desktop").problems.join(" "), /no arguments/);
});
