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

test("names beginning with '..' inside the project are allowed", () => {
  const { project } = makeProject();
  assert.doesNotThrow(() => safeTarget(project, "..notes/readme.md"));
});

test("symlink directory inside project pointing outside is rejected", (t) => {
  const { project, outside } = makeProject();
  if (!trySymlink(t, outside, join(project, "link"), "dir")) return;
  assert.throws(() => safeTarget(project, "link/evil.txt"), /Symlink escapes project/);
});

test("symlink file inside project pointing outside is rejected on write", async (t) => {
  const { project, outside } = makeProject();
  const victim = join(outside, "victim.txt");
  writeFileSync(victim, "original");
  if (!trySymlink(t, victim, join(project, "alias.txt"))) return;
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
