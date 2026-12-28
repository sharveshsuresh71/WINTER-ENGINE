// Durable journal and audit log: writes survive a restart, interrupted writes are reported, and a torn
// last line does not break recovery. Uses a real temporary folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal } from "../dist/ai/journal.js";

const dir = () => mkdtempSync(join(tmpdir(), "winter-journal-"));

test("a committed write is not reported as interrupted after a restart", async () => {
  const d = dir();
  const j = await Journal.open(d);
  await j.begin({ txn: "t1", client: "local", tool: "entity_create", version: 1, opHash: "h1" });
  await j.end("commit", "t1");
  const reopened = await Journal.open(d);
  assert.deepEqual(await reopened.interrupted(), []);
});

test("a write that began but never ended is reported as interrupted", async () => {
  const d = dir();
  const j = await Journal.open(d);
  await j.begin({ txn: "t2", client: "local", tool: "entity_create", version: 3, opHash: "h2" });
  // simulated crash: no commit or abort written
  const reopened = await Journal.open(d);
  const pending = await reopened.interrupted();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].txn, "t2");
  assert.equal(pending[0].version, 3);
  assert.equal(await reopened.resolveInterrupted(), 1);
  assert.deepEqual(await reopened.interrupted(), [], "resolved writes are no longer pending");
});

test("a torn last line from a crash does not hide earlier complete entries", async () => {
  const d = dir();
  const j = await Journal.open(d);
  await j.begin({ txn: "t3", client: "local", tool: "entity_create", version: 1, opHash: "h3" });
  appendFileSync(join(d, "journal.jsonl"), '{"kind":"commit","txn":"t3"'); // cut off mid-write
  const pending = await (await Journal.open(d)).interrupted();
  assert.equal(pending.length, 1, "t3 still counts as interrupted because its commit was never complete");
});

test("the audit log keeps every record in order across restarts", async () => {
  const d = dir();
  const a = await Journal.open(d);
  await a.audit({ seq: 1, client: "remote", tool: "scene_read", ok: true, version: 1 });
  await a.audit({ seq: 2, client: "local", tool: "entity_create", ok: false, version: 1, error: "not_approved" });
  const b = await Journal.open(d);
  const log = await b.auditLog();
  assert.deepEqual(log.map((r) => r.seq), [1, 2]);
  assert.equal(log[1].error, "not_approved");
});
