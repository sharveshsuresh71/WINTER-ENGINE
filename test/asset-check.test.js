// Asset checks: missing files, corrupted or renamed files (wrong contents for the extension), and
// duplicate references. Uses in-memory files; the same function runs on disk in the host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAssets, signatureProblem } from "../dist/core/asset-check.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
const files = { "assets/logo.png": PNG, "assets/hero.glb": GLB, "assets/renamed.png": new TextEncoder().encode("this is text, not an image") };

test("a clean asset is reported ok, a missing one is reported missing", () => {
  const r = checkAssets([{ path: "assets/logo.png" }, { path: "assets/gone.png" }], (p) => files[p] ?? null);
  assert.deepEqual(r.ok, ["assets/logo.png"]);
  assert.deepEqual(r.missing, ["assets/gone.png"]);
});

test("a file with the wrong contents for its extension is reported corrupt", () => {
  const r = checkAssets([{ path: "assets/renamed.png" }], (p) => files[p]);
  assert.equal(r.corrupt.length, 1);
  assert.match(r.corrupt[0].reason, /not a PNG/);
});

test("a truncated file is reported, not treated as valid", () => {
  assert.match(signatureProblem("x.glb", new Uint8Array([0x67, 0x6c])), /too short/);
});

test("an extension this check does not know is left alone, not failed", () => {
  assert.equal(signatureProblem("notes.txt", new Uint8Array([1, 2])), null);
});

test("the same file referenced twice is checked once", () => {
  let reads = 0;
  checkAssets([{ path: "assets/logo.png" }, { path: "assets/logo.png" }], (p) => { reads++; return files[p]; });
  assert.equal(reads, 1);
});
