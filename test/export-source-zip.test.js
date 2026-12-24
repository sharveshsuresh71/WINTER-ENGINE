import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { buildExport, isExcluded, REQUIRED_FILES } from "../scripts/export-source-zip.mjs";

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "winter-fixture-"));
  const put = (rel, body = "x") => {
    const abs = join(root, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, body);
  };
  for (const rel of REQUIRED_FILES) put(rel, rel === "package.json" ? JSON.stringify({ version: "9.9.9" }) : "ok");
  put("src/render/scene.ts", "export const a = 1;");
  put("node_modules/dep/index.js", "dep");
  put("dist/out.js", "built");
  put(".git/HEAD", "ref");
  put(".env", "TOKEN=secret");
  put("keys/server.pem", "pem");
  put("logs/run.log", "log");
  put("dist-export/old.zip", "old");
  return root;
}

test("isExcluded rejects dependencies, build output, git and credentials", () => {
  assert.equal(isExcluded("node_modules/x/y.js"), "excluded directory");
  assert.equal(isExcluded("dist/a.js"), "excluded directory");
  assert.equal(isExcluded(".git/HEAD"), "excluded directory");
  assert.equal(isExcluded(".env"), "credential or temporary file");
  assert.equal(isExcluded("certs/prod.pem"), "credential or temporary file");
  assert.ok(isExcluded("desktop/src-tauri/target/x"), "cargo target must be excluded");
  assert.equal(isExcluded("src/engine/engine.ts"), null);
});

test("buildExport writes a verified ZIP with a manifest and excludes secrets", () => {
  const root = makeFixture();
  const outDir = mkdtempSync(join(tmpdir(), "winter-out-"));
  try {
    const { zipPath, manifest } = buildExport({ root, outDir });
    assert.ok(existsSync(zipPath));
    assert.equal(manifest.version, "9.9.9");
    const paths = manifest.files.map((f) => f.path);
    assert.ok(paths.includes("src/render/scene.ts"));
    assert.ok(paths.includes("src/engine/engine.ts") || paths.includes("bin/winter.js"));
    for (const bad of ["node_modules/dep/index.js", "dist/out.js", ".git/HEAD", ".env", "keys/server.pem", "logs/run.log", "dist-export/old.zip"]) {
      assert.ok(!paths.includes(bad), `${bad} must not be exported`);
    }
    const listing = execFileSync("unzip", ["-Z1", zipPath]).toString();
    assert.ok(listing.includes("winter-engine-source-9.9.9/MANIFEST.json"));
    assert.ok(!listing.includes("node_modules"));
    const manifestInZip = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    assert.equal(manifestInZip.version, "9.9.9");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("buildExport fails when a required file is missing", () => {
  const root = makeFixture();
  const outDir = mkdtempSync(join(tmpdir(), "winter-out-"));
  try {
    rmSync(join(root, "bin"), { recursive: true, force: true });
    assert.throws(() => buildExport({ root, outDir }), /required files missing: bin\/winter.js/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  }
});
