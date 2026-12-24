// Phase 1 foundation tests: symlink containment and prefix-name handling in safeTarget.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeTarget, applyFiles } from "../dist/cli/apply.js";

function makeProject() {
  const base = mkdtempSync(join(tmpdir(), "winter-p1-"));
  const project = join(base, "proj");
  const outside = join(base, "outside");
  mkdirSync(project);
  mkdirSync(outside);
  return { base, project, outside };
}

test("names beginning with '..' inside the project are allowed", () => {
  const { project } = makeProject();
  assert.doesNotThrow(() => safeTarget(project, "..notes/readme.md"));
});

test("symlink directory inside project pointing outside is rejected", () => {
  const { project, outside } = makeProject();
  symlinkSync(outside, join(project, "link"), "dir");
  assert.throws(() => safeTarget(project, "link/evil.txt"), /Symlink escapes project/);
});

test("symlink file inside project pointing outside is rejected on write", async () => {
  const { project, outside } = makeProject();
  const victim = join(outside, "victim.txt");
  writeFileSync(victim, "original");
  symlinkSync(victim, join(project, "alias.txt"));
  await assert.rejects(applyFiles(project, [{ path: "alias.txt", content: "pwned" }]), /Symlink escapes project/);
});

test("ordinary nested write still works", async () => {
  const { project } = makeProject();
  const written = await applyFiles(project, [{ path: "src/scenes/main.json", content: "{}" }]);
  assert.deepEqual(written, ["src/scenes/main.json"]);
});

test("empty and absolute paths are rejected", () => {
  const { project } = makeProject();
  assert.throws(() => safeTarget(project, ""));
  assert.throws(() => safeTarget(project, "/etc/passwd"));
});
