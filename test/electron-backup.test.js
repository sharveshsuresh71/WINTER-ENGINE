// Project backup and restore for the Electron app: round trip, secrets left out, checksum and path
// checks, refusal to overwrite, and a restored project that opens and validates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const backup = require("../desktop-electron/backend/backup.cjs");
const { writeZip, readZip, crc32 } = require("../desktop-electron/backend/zip.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-backup-${tag}-`));

function gameProject() {
  const root = join(tempDir("game"), "game");
  project.createProject(root, "Backup Game");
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
  writeFileSync(join(root, ".env"), "SECRET=1");
  mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(root, "node_modules", "pkg", "index.js"), "x");
  mkdirSync(join(root, "backups"), { recursive: true });
  writeFileSync(join(root, "backups", "old.zip"), "old");
  return root;
}

test("zip writer and reader round-trip, and the CRC-32 matches the standard check value", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  const entries = [{ name: "a.txt", data: Buffer.from("hello") }, { name: "dir/b.bin", data: Buffer.alloc(300, 7) }];
  const back = readZip(writeZip(entries));
  assert.equal(back.get("a.txt").toString(), "hello");
  assert.deepEqual(back.get("dir/b.bin"), Buffer.alloc(300, 7));
});

test("zip reader refuses a damaged entry, a duplicate name, and a compressed entry", () => {
  const good = writeZip([{ name: "a.txt", data: Buffer.from("hello") }]);
  const damaged = Buffer.from(good);
  damaged[30 + 5] ^= 0xff; // a data byte
  assert.throws(() => readZip(damaged), /CRC-32/);
  const twice = writeZip([{ name: "a.txt", data: Buffer.from("1") }, { name: "a.txt", data: Buffer.from("2") }]);
  assert.throws(() => readZip(twice), /appears twice/);
  const deflated = Buffer.from(good);
  const cdAt = deflated.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  deflated.writeUInt16LE(8, cdAt + 10);
  assert.throws(() => readZip(deflated), /compressed/);
});

test("a backup holds the project and its checksums, and leaves out secrets and generated folders", () => {
  const root = gameProject();
  const dest = join(tempDir("out"), "game.winterbackup.zip");
  const res = backup.createBackup({ projectRoot: root, dest });
  assert.equal(res.dest, dest);
  const archive = readZip(readFileSync(dest));
  assert.ok(archive.has("winter.project.json"));
  assert.ok(archive.has("scenes/main.scene.json"));
  assert.ok(archive.has("assets/hero.glb"));
  assert.ok(archive.has("backup.json"));
  for (const name of archive.keys()) {
    assert.ok(!/^(\.env|node_modules|backups)/.test(name), `${name} should not be in a backup`);
  }
});

test("a backup restores to an identical project that opens and validates", () => {
  const root = gameProject();
  const zip = join(tempDir("zip"), "g.zip");
  backup.createBackup({ projectRoot: root, dest: zip });
  const dest = join(tempDir("restore"), "restored");
  const res = backup.restoreBackup({ zipPath: zip, dest });
  assert.equal(res.name, "Backup Game");
  assert.equal(readFileSync(join(dest, "scenes/main.scene.json"), "utf8"), readFileSync(join(root, "scenes/main.scene.json"), "utf8"));
  assert.equal(project.openProject(dest).name, "Backup Game");
  assert.deepEqual(project.missingAssets(dest, project.loadScene(dest, "scenes/main.scene.json")), []);
  assert.equal(existsSync(join(dest, ".env")), false);
  assert.equal(readdirSync(dirname(dest)).some((n) => n.startsWith(".restore-")), false, "no staging folder left behind");
});

test("backup refuses to overwrite an existing file", () => {
  const root = gameProject();
  const dest = join(tempDir("exists"), "g.zip");
  writeFileSync(dest, "keep");
  assert.throws(() => backup.createBackup({ projectRoot: root, dest }), /already exists/);
  assert.equal(readFileSync(dest, "utf8"), "keep");
});

test("restore refuses a backup with a changed file, and writes nothing", () => {
  const root = gameProject();
  const zip = join(tempDir("tamper"), "g.zip");
  backup.createBackup({ projectRoot: root, dest: zip });
  const archive = readZip(readFileSync(zip));
  archive.set("scenes/main.scene.json", Buffer.from('{"changed":true}'));
  const entries = [...archive].map(([name, data]) => ({ name, data }));
  // Rebuild the archive so the CRC is valid but the SHA-256 in backup.json is not.
  writeFileSync(zip, writeZip(entries));
  const dest = join(tempDir("tamper-out"), "restored");
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest }), /scenes\/main\.scene\.json does not match its checksum/);
  assert.equal(existsSync(dest), false);
});

test("restore refuses a backup with a path that climbs out of the folder", () => {
  const info = { kind: "winter-backup", formatVersion: 1, name: "X", files: [{ path: "../evil.txt", bytes: 1, sha256: "x" }] };
  const zip = join(tempDir("evil"), "e.zip");
  writeFileSync(zip, writeZip([{ name: "backup.json", data: Buffer.from(JSON.stringify(info)) }]));
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest: join(tempDir("evil-out"), "r") }), /unsafe path/);
});

test("restore refuses a backup with an extra file that is not in its manifest", () => {
  const root = gameProject();
  const zip = join(tempDir("extra"), "g.zip");
  backup.createBackup({ projectRoot: root, dest: zip });
  const archive = readZip(readFileSync(zip));
  archive.set("stray.txt", Buffer.from("x"));
  writeFileSync(zip, writeZip([...archive].map(([name, data]) => ({ name, data }))));
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest: join(tempDir("extra-out"), "r") }), /stray\.txt/);
});

test("restore refuses a non-empty folder rather than mixing files into it", () => {
  const root = gameProject();
  const zip = join(tempDir("busy"), "g.zip");
  backup.createBackup({ projectRoot: root, dest: zip });
  const busy = tempDir("busy-dest");
  writeFileSync(join(busy, "keep.txt"), "x");
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest: busy }), /not empty/);
});

test("restore is refused for a file that is not a WINTER backup", () => {
  const zip = join(tempDir("plain"), "p.zip");
  writeFileSync(zip, writeZip([{ name: "hello.txt", data: Buffer.from("hi") }]));
  assert.throws(() => backup.restoreBackup({ zipPath: zip, dest: join(tempDir("plain-out"), "r") }), /not a WINTER backup/);
});
