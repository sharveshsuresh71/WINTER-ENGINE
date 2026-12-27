// Failure recovery for restoring backups and opening archives. A restore that fails part way must
// leave nothing behind: no target folder, no staging folder, and no half-written project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, existsSync, readdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const backup = require("../desktop-electron/backend/backup.cjs");
const archive = require("../desktop-electron/backend/archive.cjs");
const { writeZip } = require("../desktop-electron/backend/zip.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-fail-${tag}-`));

// A project whose scene uses hero.glb, then the asset is deleted. Backing it up still works (the scene
// and the other files are all there), but restoring it must fail validation because the asset is gone.
function projectWithMissingAsset() {
  const root = join(tempDir("game"), "game");
  project.createProject(root, "Broken Game");
  const src = tempDir("src");
  const glb = Buffer.alloc(12);
  glb.write("glTF", 0, "ascii");
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(12, 8);
  writeFileSync(join(src, "hero.glb"), glb);
  project.importAsset(root, join(src, "hero.glb"));
  const transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  project.saveScene(root, "scenes/main.scene.json", {
    formatVersion: 1, name: "Main", nextId: 2,
    entities: [{ id: 1, name: "Hero", parent: null, transform, mesh: "assets/hero.glb" }],
  });
  rmSync(join(root, "assets", "hero.glb"));
  return root;
}

// The folder's siblings after a failed restore: any staging folder would start with .restore- or .open-
const leftovers = (dir) => readdirSync(dir).filter((n) => n.startsWith(".restore-") || n.startsWith(".open-"));

test("a backup whose project is missing an asset is refused on restore, and nothing is left behind", () => {
  const root = projectWithMissingAsset();
  const zip = join(tempDir("zip"), "broken.zip");
  backup.createBackup({ projectRoot: root, dest: zip });

  const parent = tempDir("restore-parent");
  const dest = join(parent, "restored");
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest }), /missing assets: assets\/hero\.glb/);
  assert.equal(existsSync(dest), false, "no partial project folder");
  assert.deepEqual(leftovers(parent), [], "no staging folder");
});

test("a failed restore into a folder that already existed and was empty leaves that folder empty", () => {
  const root = projectWithMissingAsset();
  const zip = join(tempDir("zip"), "broken2.zip");
  backup.createBackup({ projectRoot: root, dest: zip });

  const parent = tempDir("restore-empty");
  const dest = join(parent, "restored");
  require("node:fs").mkdirSync(dest);
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest }));
  assert.equal(existsSync(dest), true, "the folder that was there is not removed");
  assert.deepEqual(readdirSync(dest), [], "and it is still empty");
  assert.deepEqual(leftovers(parent), []);
});

test("opening an archive with a missing asset is refused, and nothing is left behind", () => {
  const root = projectWithMissingAsset();
  // A plain ZIP of the project (not a WINTER backup), as another tool would write it.
  const entries = [];
  const walk = (dir, prefix) => {
    for (const n of readdirSync(dir)) {
      const abs = join(dir, n);
      if (require("node:fs").statSync(abs).isDirectory()) walk(abs, `${prefix}${n}/`);
      else entries.push({ name: `${prefix}${n}`, data: readFileSync(abs) });
    }
  };
  walk(root, "");
  const zip = join(tempDir("plain"), "plain.zip");
  writeFileSync(zip, writeZip(entries));

  const parent = tempDir("open-parent");
  const dest = join(parent, "opened");
  assert.throws(() => archive.openProjectArchive({ zipPath: zip, dest }), /missing assets: assets\/hero\.glb/);
  assert.equal(existsSync(dest), false);
  assert.deepEqual(leftovers(parent), []);
});

test("a corrupt backup is refused before any folder is created", () => {
  const root = projectWithMissingAsset();
  const zip = join(tempDir("zip"), "good.zip");
  backup.createBackup({ projectRoot: root, dest: zip });
  const bytes = readFileSync(zip);
  // Flip a byte in the middle of the archive: the checksum or the zip structure must catch it.
  bytes[Math.floor(bytes.length / 2)] ^= 0xff;
  const bad = join(tempDir("zip"), "corrupt.zip");
  writeFileSync(bad, bytes);

  const parent = tempDir("corrupt-parent");
  const dest = join(parent, "restored");
  assert.throws(() => backup.restoreBackup({ zipPath: bad, dest }));
  assert.equal(existsSync(dest), false);
  assert.deepEqual(leftovers(parent), []);
});
