// Phase 1 foundation tests: symlink containment and prefix-name handling in safeTarget.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync } from "node:fs";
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

// Phase 1 correction: the generation path imports src/apply.js, which had the old, unhardened
// safeTarget. These tests run that file directly and check it matches the hardened CLI version.
import * as srcApply from "../src/apply.js";
import * as cliApply from "../dist/cli/apply.js";

const CASES = ["..notes/readme.md", "a/../b.txt", "../escape.txt", "", "/etc/passwd", "ok/nested/file.txt"];
for (const name of ["src/apply.js", "dist/cli/apply.js"]) {
  const mod = name === "src/apply.js" ? srcApply : cliApply;
  test(`${name}: names beginning with '..' are allowed, traversal is refused`, () => {
    const { project } = makeProject();
    assert.doesNotThrow(() => mod.safeTarget(project, "..notes/readme.md"));
    assert.throws(() => mod.safeTarget(project, "../escape.txt"), /escapes|rejected/);
    assert.throws(() => mod.safeTarget(project, ""));
    assert.throws(() => mod.safeTarget(project, "/etc/passwd"), /Absolute/);
  });
  test(`${name}: a symlink inside the project pointing outside is rejected`, (t) => {
    const { project, outside } = makeProject();
    if (!trySymlink(t, outside, join(project, "link"), "dir")) return;
    assert.throws(() => mod.safeTarget(project, "link/evil.txt"), /Symlink escapes project/);
  });
  test(`${name}: a symlinked file write is refused and the outside file is untouched`, async (t) => {
    const { project, outside } = makeProject();
    const victim = join(outside, "victim.txt");
    writeFileSync(victim, "original");
    if (!trySymlink(t, victim, join(project, "alias.txt"))) return;
    await assert.rejects(mod.applyFiles(project, [{ path: "alias.txt", content: "pwned" }]), /Symlink escapes project/);
    assert.equal(readFileSync(victim, "utf8"), "original");
  });
}

test("src/apply.js and dist/cli/apply.js agree on every case", () => {
  const { project } = makeProject();
  const outcome = (mod, p) => { try { return { ok: mod.safeTarget(project, p) }; } catch (e) { return { err: true }; } };
  for (const p of CASES) assert.deepEqual(outcome(srcApply, p), outcome(cliApply, p), `differs for ${JSON.stringify(p)}`);
});
