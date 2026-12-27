// Phase 5 tests: provider client against a local mock server; tool validation, approval,
// atomic write and rollback, containment.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chat, validateConfig, ProviderError } from "../dist/cli/ai/provider.js";
import { readProjectFile, writeProjectFiles } from "../dist/cli/ai/tools.js";

function mockServer(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, "127.0.0.1", () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/v1` }));
  });
}

const proj = () => mkdtempSync(join(tmpdir(), "winter-p5-"));

// Windows only allows symlinks with Developer Mode or admin rights. Without them the test is
// skipped with a reason; any other error still fails it.
function trySymlink(t, target, path, type) {
  try {
    symlinkSync(target, path, type);
    return true;
  } catch (e) {
    if (e.code === "EPERM" || e.code === "EACCES") {
      t.skip("symlinks need Developer Mode or admin rights on this Windows install");
      return false;
    }
    throw e;
  }
}

test("provider returns text and usage from an OpenAI-compatible response", async () => {
  const { srv, url } = await mockServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      const got = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: `echo:${got.model}` } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }));
    });
  });
  try {
    const r = await chat({ baseUrl: url, model: "local-test" }, [{ role: "user", content: "hi" }]);
    assert.equal(r.text, "echo:local-test");
    assert.deepEqual(r.usage, { promptTokens: 3, completionTokens: 2 });
  } finally { srv.close(); }
});

test("provider surfaces HTTP errors and redacts the key from the message", async () => {
  process.env.WINTER_TEST_KEY = "sk-secret-value-123";
  const { srv, url } = await mockServer((req, res) => {
    res.writeHead(401); res.end("bad key sk-secret-value-123");
  });
  try {
    await assert.rejects(
      chat({ baseUrl: url, model: "m", apiKeyEnv: "WINTER_TEST_KEY" }, [{ role: "user", content: "x" }]),
      (e) => e instanceof ProviderError && e.status === 401 && !e.message.includes("sk-secret-value-123") && e.message.includes("[REDACTED]"),
    );
  } finally { srv.close(); delete process.env.WINTER_TEST_KEY; }
});

test("provider times out and can be cancelled", async () => {
  const { srv, url } = await mockServer(() => { /* never respond */ });
  try {
    await assert.rejects(chat({ baseUrl: url, model: "m", timeoutMs: 100 }, []), ProviderError);
    const ctrl = new AbortController();
    const p = chat({ baseUrl: url, model: "m", timeoutMs: 5000 }, [], { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 50);
    await assert.rejects(p, ProviderError);
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

test("provider config validation rejects bad input", () => {
  assert.throws(() => validateConfig({ baseUrl: "not a url", model: "m" }), ProviderError);
  assert.throws(() => validateConfig({ baseUrl: "file:///etc", model: "m" }), ProviderError);
  assert.throws(() => validateConfig({ baseUrl: "http://localhost:1/v1", model: "  " }), ProviderError);
});

test("read tool rejects unknown fields and escaping paths", async () => {
  const p = proj();
  await assert.rejects(readProjectFile(p, { path: "a", extra: 1 }));
  await assert.rejects(readProjectFile(p, { path: "../secret" }), /escapes/);
});

test("write tool needs approval; denial writes nothing", async () => {
  const p = proj();
  const r = await writeProjectFiles(p, { files: [{ path: "a.txt", content: "A" }] }, () => false);
  assert.equal(r.ok, false);
  assert.equal(existsSync(join(p, "a.txt")), false);
});

test("write tool reports overwrites to the approver", async () => {
  const p = proj();
  writeFileSync(join(p, "a.txt"), "old");
  let seen;
  await writeProjectFiles(p, { files: [{ path: "a.txt", content: "new" }, { path: "b/c.txt", content: "C" }] }, (s) => { seen = s; return true; });
  assert.deepEqual(seen.overwrites, ["a.txt"]);
  assert.equal(readFileSync(join(p, "a.txt"), "utf8"), "new");
  assert.equal(readFileSync(join(p, "b/c.txt"), "utf8"), "C");
});

test("duplicate paths in one change are rejected", async () => {
  const p = proj();
  await assert.rejects(writeProjectFiles(p, { files: [{ path: "x", content: "1" }, { path: "x", content: "2" }] }, () => true), /duplicate/);
});

test("symlink escape is refused before any write", async (t) => {
  const p = proj();
  const outside = mkdtempSync(join(tmpdir(), "winter-out-"));
  if (!trySymlink(t, outside, join(p, "link"), "dir")) return;
  await assert.rejects(writeProjectFiles(p, { files: [{ path: "link/evil.txt", content: "x" }] }, () => true), /Symlink escapes/);
  assert.equal(existsSync(join(outside, "evil.txt")), false);
});

test("failed multi-file write rolls back earlier files", async () => {
  const p = proj();
  writeFileSync(join(p, "keep.txt"), "original");
  // "blocked" is a file, so creating "blocked/x.txt" fails after keep.txt was already written.
  writeFileSync(join(p, "blocked"), "i am a file");
  const r = await writeProjectFiles(p, { files: [{ path: "keep.txt", content: "changed" }, { path: "blocked/x.txt", content: "x" }] }, () => true);
  assert.equal(r.ok, false);
  assert.match(r.message, /rolled back/);
  assert.equal(readFileSync(join(p, "keep.txt"), "utf8"), "original");
});
