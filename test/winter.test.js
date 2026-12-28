import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseReply, safeTarget, applyFiles } from "../dist/cli/apply.js";
import { claudeDesktopConfig, opencodeConfig, chatgptPromptPack, chatgptMcpSetup } from "../dist/cli/configs.js";
import { getProvider } from "../dist/cli/providers.js";
import { callTool } from "../dist/cli/mcp.js";

test("all three providers are registered", () => {
  for (const id of ["claude-desktop", "opencode", "chatgpt-web"]) assert.ok(getProvider(id));
  assert.throws(() => getProvider("nope"));
});

test("Claude Desktop config points at the Winter MCP server", () => {
  const out = claudeDesktopConfig("/p");
  const json = JSON.parse(out.content);
  const server = json.mcpServers["winter-engine"];
  assert.equal(server.command, "node");
  assert.match(server.args[0], /desktop-electron[\\/]mcp[\\/]server\.cjs$/);
  assert.ok(server.env.WINTER_MCP_ROOTS);
});

test("OpenCode config uses the shared MCP backend and current V2 server schema", () => {
  const out = JSON.parse(opencodeConfig("/p", { localModel: "lm-studio" }).content);
  assert.equal(out.provider["winter-local"].options.baseURL, "http://localhost:1234/v1");
  const server = out.mcp.servers["winter-engine"];
  assert.equal(server.type, "local");
  assert.ok(Array.isArray(server.command));
  assert.match(server.command.at(-1), /desktop-electron[\\/]mcp[\\/]server\.cjs$/);
  // The generated config resolves the project root; on Windows that is a drive path (C:\p).
  assert.equal(server.environment.WINTER_MCP_ROOTS, resolve("/p"));
  assert.equal(server.cwd, resolve("/p"));
  assert.equal(server.disabled, false);
});

test("OpenCode config rejects unknown local hosts", () => {
  assert.throws(() => opencodeConfig("/p", { localModel: "mystery" }));
});

test("ChatGPT MCP setup creates a private token launcher and remote connection guide", () => {
  const files = chatgptMcpSetup("/game/project");
  assert.deepEqual(files.map((f) => f.file), ["chatgpt-connect.ps1", "CHATGPT_CONNECT.md"]);
  assert.match(files[0].content, /WINTER_MCP_TOKEN/);
  assert.match(files[0].content, /WINTER_MCP_ROOTS/);
  assert.match(files[0].content, /http\.cjs/);
  assert.match(files[1].content, /read-only inspection tools/);
  assert.match(files[1].content, /Secure MCP Tunnel/);
});

test("ChatGPT prompt pack includes the task and the reply format", () => {
  const out = chatgptPromptPack("add a jump");
  assert.match(out.content, /add a jump/);
  assert.match(out.content, /"files"/);
});

test("parseReply reads the fenced JSON block", () => {
  const files = parseReply('Here:\n```json\n{"files":[{"path":"a.js","content":"x"}]}\n```');
  assert.deepEqual(files, [{ path: "a.js", content: "x" }]);
});

test("parseReply rejects a reply with no block", () => {
  assert.throws(() => parseReply("no json here"));
});

test("safeTarget blocks path traversal and absolute paths", () => {
  assert.throws(() => safeTarget("/proj", "../etc/passwd"));
  assert.throws(() => safeTarget("/proj", "/etc/passwd"));
  assert.match(safeTarget("/proj", "src/a.js"), /src[\\/]a\.js$/);
});

test("applyFiles writes inside the project", async () => {
  const dir = await mkdtemp(join(tmpdir(), "winter-"));
  await applyFiles(dir, [{ path: "src/hi.txt", content: "hello" }]);
  assert.equal(await readFile(join(dir, "src/hi.txt"), "utf8"), "hello");
});

test("MCP read_file refuses paths outside the project", async () => {
  const dir = await mkdtemp(join(tmpdir(), "winter-"));
  await assert.rejects(callTool(dir, "winter_read_file", { path: "../x" }));
});

test("new projects include the gamedev skills by default and record them", async () => {
  const { createProject } = await import("../dist/cli/project.js");
  const { existsSync } = await import("node:fs");
  const dir = join(await mkdtemp(join(tmpdir(), "winter-new-")), "game");
  const m = await createProject(dir, { name: "demo" });
  assert.equal(m.physics.backend, "jolt");
  assert.ok(m.skills);
  assert.ok(existsSync(join(dir, "agent-skills", "LICENSE")));
});

test("--no-skills creates a project without the skills folder", async () => {
  const { createProject } = await import("../dist/cli/project.js");
  const { existsSync } = await import("node:fs");
  const dir = join(await mkdtemp(join(tmpdir(), "winter-new-")), "game");
  const m = await createProject(dir, { withSkills: false });
  assert.equal(m.skills, null);
  assert.ok(!existsSync(join(dir, "agent-skills")));
});

test("reply schema (zod) rejects malformed files", () => {
  assert.throws(() => parseReply('```json\n{"files":[{"path":"","content":"x"}]}\n```'), /path must not be empty/);
  assert.throws(() => parseReply('```json\n{"files":[{"path":"a.ts","content":5}]}\n```'), /schema/);
  assert.throws(() => parseReply('```json\n{"files":"nope"}\n```'), /schema/);
});

test("MCP read_file validates arguments (zod, strict)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zod-mcp-"));
  await assert.rejects(callTool(dir, "winter_read_file", { path: "", extra: 1 }), /Invalid arguments/);
  await assert.rejects(callTool(dir, "winter_read_file", {}), /Invalid arguments/);
});
