// KHR_draco_mesh_compression, Node side: decodes the real Draco build from vendor/draco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGltf } from "../dist/render/gltf.js";
import { createDracoDecoder } from "../dist/render/draco.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const createDecoderModule = require(join(root, "vendor/draco/draco_decoder_gltf_nodejs.js"));

const EXPECTED_VERTICES = 34834;   // bunny.drc, read from the decoder
const EXPECTED_TRIANGLES = 69451;

test("Draco primitive without a decoder is rejected with a clear message", async () => {
  const bytes = await readFile(join(root, "test/fixtures/bunny-draco.glb"));
  assert.throws(() => parseGltf(new Uint8Array(bytes)), /needs a Draco decoder/);
});

test("Draco GLB decodes to the expected vertex and triangle counts", async () => {
  const decode = await createDracoDecoder(createDecoderModule);
  const bytes = await readFile(join(root, "test/fixtures/bunny-draco.glb"));
  const model = parseGltf(new Uint8Array(bytes), { draco: decode });
  assert.equal(model.primitives.length, 1);
  const mesh = model.primitives[0].mesh;
  assert.equal(mesh.positions.length / 3, EXPECTED_VERTICES);
  assert.equal(mesh.normals.length / 3, EXPECTED_VERTICES);
  assert.equal(mesh.indices.length / 3, EXPECTED_TRIANGLES);
  assert.ok(mesh.positions.every(Number.isFinite), "positions must be finite");
  for (const i of mesh.indices) assert.ok(i < EXPECTED_VERTICES, "index in range");
});

test("Draco decode rejects corrupt bytes with an error instead of bad geometry", async () => {
  const decode = await createDracoDecoder(createDecoderModule);
  const garbage = new Uint8Array(256).fill(7);
  assert.throws(() => decode(garbage, { POSITION: 0 }), /Draco/);
});

test("Draco module missing expected exports is reported", async () => {
  await assert.rejects(createDracoDecoder(async () => ({})), /missing "Decoder"/);
});
