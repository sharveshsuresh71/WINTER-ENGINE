// KTX2 / Basis Universal tests. The fixtures are real toktx-generated files (three.js
// examples/textures/ktx2) and the official Basis Universal transcoder WASM runs in Node through
// its UMD export, so parsing and transcoding are proven against real data — not synthetic bytes.
// The GL-dependent half (texture upload and on-screen rendering) is proven in
// ktx2.browser.test.mjs; here the GL surface is a recording stub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const ktx2 = await import("../dist/render/ktx2.js");

const FIXTURES = join(here, "fixtures", "ktx2");
const BASIS_DIR = resolve(here, "..", "assets", "wasm", "basis");
const etc1s = new Uint8Array(readFileSync(join(FIXTURES, "2d_etc1s.ktx2")));
const uastc = new Uint8Array(readFileSync(join(FIXTURES, "2d_uastc.ktx2")));
const rgba8 = new Uint8Array(readFileSync(join(FIXTURES, "2d_rgba8.ktx2")));
const bc1 = new Uint8Array(readFileSync(join(FIXTURES, "2d_bc1.ktx2")));

// Node has no DOM: load the UMD transcoder with require and hand it the wasm bytes.
async function nodeTranscoder() {
  const factory = require(join(BASIS_DIR, "basis_transcoder.js"));
  const wasmBinary = new Uint8Array(readFileSync(join(BASIS_DIR, "basis_transcoder.wasm")));
  return ktx2.initBasisTranscoder({ factory, wasmBinary });
}

// A recording WebGL2 stub: enough surface for the upload paths, no GL required.
function recordingGL() {
  const calls = [];
  const gl = {
    TEXTURE_2D: 3553, TEXTURE_CUBE_MAP: 34067,
    RGBA8: 32856 /* 0x8058 */, SRGB8_ALPHA8: 32849 /* 0x8051 */, RGBA: 6408, UNSIGNED_BYTE: 5121,
    TEXTURE_MIN_FILTER: 10241, TEXTURE_MAG_FILTER: 10240, TEXTURE_WRAP_S: 10242, TEXTURE_WRAP_T: 10243,
    LINEAR_MIPMAP_LINEAR: 9987, LINEAR: 9729, CLAMP_TO_EDGE: 33071,
    createTexture: () => ({ id: calls.push(["createTexture"]) && calls.length }),
    bindTexture: (t, x) => calls.push(["bindTexture", t, x && x.id]),
    texParameteri: (t, p, v) => calls.push(["texParameteri", t, p, v]),
    texImage2D: (t, level, internal, w, h, b, format, type, data) =>
      calls.push(["texImage2D", t, level, internal, w, h, format, type, data && data.byteLength]),
    compressedTexImage2D: (t, level, internal, w, h, b, data) =>
      calls.push(["compressedTexImage2D", t, level, internal, w, h, data && data.byteLength]),
    getExtension: () => null,
    // The sRGB upload path checks getError against NO_ERROR to decide on the RGBA8 fallback; the
    // stub reports a healthy context so the hardware-sRGB branch is the one under test.
    NO_ERROR: 0,
    getError: () => 0,
  };
  return { gl, calls };
}

test("parseKtx2 reads the real container layout of an uncompressed fixture", () => {
  const ktx = ktx2.parseKtx2(rgba8);
  assert.equal(ktx.header.vkFormat, 43); // R8G8B8A8_SRGB
  assert.equal(ktx.header.pixelWidth, 40);
  assert.equal(ktx.header.pixelHeight, 40);
  assert.ok(ktx.header.levelCount >= 1, `fixture has ${ktx.header.levelCount} levels`);
  assert.equal(ktx.isBasisu, false);
  // One layer x one face: exactly one image per level.
  assert.equal(ktx.images.length, ktx.header.levelCount);
  const level0 = ktx.images.find((i) => i.level === 0);
  assert.ok(level0.byteLength >= 40 * 40 * 4, `level 0 carries ${level0.byteLength} bytes`);
  assert.equal(level0.width, 40);
  assert.equal(level0.height, 40);
  // The DFD transfer function says sRGB, which is what drives the SRGB8_ALPHA8 upload.
  assert.equal(ktx.dfd.transferFunction, 2);
});

test("parseKtx2 identifies BasisLZ containers and rejects malformed input by name", () => {
  const ktx = ktx2.parseKtx2(etc1s);
  assert.equal(ktx.isBasisu, true);
  assert.equal(ktx.header.vkFormat, 0); // VK_FORMAT_UNDEFINED marks Basis containers
  assert.equal(ktx.header.supercompressionScheme, 1); // BASISLZ (ktx-parse enum: NONE 0, BASISLZ 1, ZSTD 2)
  assert.equal(ktx.header.pixelWidth, 40);
  assert.equal(ktx.header.levelCount, 6);
  assert.throws(() => ktx2.parseKtx2(new Uint8Array(10)), /too short/);
  assert.throws(() => ktx2.parseKtx2(new Uint8Array(200)), /bad identifier/);
});

test("transcodeKtx2Basisu decodes the ETC1S and UASTC fixtures with the official transcoder", async () => {
  const mod = await nodeTranscoder();
  assert.ok(mod && typeof mod.KTX2File === "function", "transcoder module exposes KTX2File");

  const t = ktx2.transcodeKtx2Basisu(etc1s, { module: mod });
  assert.equal(t.encoding, "ETC1S");
  assert.equal(t.width, 40);
  assert.equal(t.height, 40);
  assert.equal(t.faces.length, 1);
  assert.equal(t.faces[0].mipmaps.length, 6);
  const m0 = t.faces[0].mipmaps[0];
  assert.equal(m0.data.length, 40 * 40 * 4, "RGBA32 target: 4 bytes per pixel");
  // Real pixels: not zeros, and a real pattern (more than a couple of distinct colors).
  let nonZero = 0;
  const distinct = new Set();
  for (let i = 0; i < m0.data.length; i += 4) {
    if (m0.data[i] || m0.data[i + 1] || m0.data[i + 2] || m0.data[i + 3]) nonZero++;
    distinct.add(`${m0.data[i]},${m0.data[i + 1]},${m0.data[i + 2]}`);
  }
  assert.ok(nonZero > m0.data.length / 8, `expected real pixel data, ${nonZero} non-zero bytes`);
  assert.ok(distinct.size > 4, `expected a pattern, saw ${distinct.size} distinct colors`);
  // The smallest mip exists and its data size matches its dimensions.
  const last = t.faces[0].mipmaps[5];
  assert.ok(last.width >= 1 && last.height >= 1);
  assert.equal(last.data.length, last.width * last.height * 4);

  const u = ktx2.transcodeKtx2Basisu(uastc, { module: mod });
  assert.equal(u.encoding, "UASTC");
  assert.equal(u.faces[0].mipmaps[0].data.length, 40 * 40 * 4);
});

test("transcodeKtx2Basisu fails by name without an initialized transcoder", () => {
  ktx2.resetBasisTranscoder();
  assert.equal(ktx2.isBasisTranscoderReady(), false);
  assert.throws(() => ktx2.transcodeKtx2Basisu(etc1s), /not initialized/);
});

test("transcodeKtx2Basisu rejects a non-Basis KTX2 container", async () => {
  const mod = await nodeTranscoder();
  // 2d_bc1 is a valid KTX2 container holding BC1 blocks, not a Basis stream.
  assert.throws(() => ktx2.transcodeKtx2Basisu(bc1, { module: mod }), /Basis|transcode|encoding|valid/i);
});

test("createTextureFromKtx2 refuses BasisLZ data and uploads sRGB RGBA8 through the stub", () => {
  const basisParsed = ktx2.parseKtx2(etc1s);
  assert.throws(() => ktx2.createTextureFromKtx2({}, basisParsed), /BasisLZ/);

  const { gl, calls } = recordingGL();
  const parsed = ktx2.parseKtx2(rgba8);
  const texture = ktx2.createTextureFromKtx2(gl, parsed);
  assert.ok(texture, "a texture handle comes back");
  const uploads = calls.filter((c) => c[0] === "texImage2D");
  assert.equal(uploads.length, parsed.header.levelCount, "every mip level uploads");
  assert.equal(uploads[0][1], gl.TEXTURE_2D);
  assert.equal(uploads[0][2], 0, "first upload is level 0");
  assert.equal(uploads[0][3], gl.SRGB8_ALPHA8, "vkFormat 43 uploads as sRGB");
  assert.equal(uploads[0][4], 40);
  assert.equal(uploads[0][5], 40);
});

test("loadKtx2Bytes routes direct formats to the parser and uploader", async () => {
  const { gl, calls } = recordingGL();
  const result = await ktx2.loadKtx2Bytes(gl, rgba8);
  assert.equal(result.info.kind, "direct");
  assert.equal(result.info.vkFormat, 43);
  assert.ok(calls.some((c) => c[0] === "texImage2D" && c[3] === gl.SRGB8_ALPHA8));
});

test("loadKtx2Bytes requires the transcoder for BasisLZ files", async () => {
  ktx2.resetBasisTranscoder();
  const { gl } = recordingGL();
  await assert.rejects(ktx2.loadKtx2Bytes(gl, etc1s), /not initialized|transcoder/i);
});

// Builds a minimal standard-layout KTX2 (the layout every writer emits, which parseKtx2 reads):
// identifier, header fields with absolute DFD/KVD offsets, the 3x-u64 level index, DFD, empty KVD,
// then the face data. Used to verify cubemap splitting and the named-error paths without waiting
// for a cubemap sample to exist upstream.
function buildSyntheticKtx2({ width, height, faceCount, layerCount, vkFormat, scheme = 0 }) {
  const slices = Math.max(1, layerCount) * Math.max(1, faceCount);
  const faceBytes = width * height * 4;
  const dataLen = slices * faceBytes;
  const dfdOfs = 104;
  const kvdOfs = dfdOfs + 44; // empty KVD
  const dataOfs = kvdOfs; // kvdLen = 0
  const buf = new Uint8Array(dataOfs + dataLen);
  const dv = new DataView(buf.buffer);
  const ident = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  ident.forEach((b, i) => { buf[i] = b; });
  dv.setUint32(12, vkFormat, true);       // vkFormat
  dv.setUint32(16, 1, true);              // typeSize
  dv.setUint32(20, width, true);
  dv.setUint32(24, height, true);
  dv.setUint32(28, 0, true);              // pixelDepth
  dv.setUint32(32, layerCount, true);
  dv.setUint32(36, faceCount, true);
  dv.setUint32(40, 1, true);              // levelCount
  dv.setUint32(44, scheme, true);         // supercompressionScheme
  dv.setUint32(48, dfdOfs, true);         // dfd offset
  dv.setUint32(52, 44, true);             // dfd length
  dv.setUint32(56, kvdOfs, true);         // kvd offset
  dv.setUint32(60, 0, true);              // kvd length (empty)
  dv.setBigUint64(64, 0n, true);          // sgd offset
  dv.setBigUint64(72, 0n, true);          // sgd length
  dv.setBigUint64(80, BigInt(dataOfs), true);   // level 0 offset
  dv.setBigUint64(88, BigInt(dataLen), true);   // level 0 length
  dv.setBigUint64(96, BigInt(dataLen), true);   // level 0 uncompressed length
  // DFD: blockSize, vendorId, descriptorType, versionNumber, blockLength, colorModel, primaries,
  // transferFunction (1 = linear), flags, then padding. Only the first 16 bytes are meaningful.
  dv.setUint32(dfdOfs, 44, true);
  dv.setUint16(dfdOfs + 4, 0, true);
  dv.setUint16(dfdOfs + 6, 0, true);
  dv.setUint16(dfdOfs + 8, 2, true);
  dv.setUint16(dfdOfs + 10, 40, true);
  buf[dfdOfs + 12] = 0;   // colorModel unspecified
  buf[dfdOfs + 13] = 1;   // BT709
  buf[dfdOfs + 14] = 1;   // transfer: linear
  buf[dfdOfs + 15] = 0;   // flags
  // Face data: each slice gets a distinct pattern so splits are verifiable.
  for (let s = 0; s < slices; s++) {
    for (let i = 0; i < faceBytes; i += 4) {
      const o = dataOfs + s * faceBytes + i;
      buf[o] = (s + 1) * 10;
      buf[o + 1] = (s + 1) * 20;
      buf[o + 2] = (s + 1) * 30;
      buf[o + 3] = 255;
    }
  }
  return buf;
}

test("parseKtx2 splits cubemap faces; texture arrays and ZSTD supercompression fail by name", () => {
  // Cubemap: six 2x2 RGBA8 faces in one level.
  const cube = buildSyntheticKtx2({ width: 2, height: 2, faceCount: 6, layerCount: 0, vkFormat: 37 });
  const ktx = ktx2.parseKtx2(new Uint8Array(cube));
  assert.equal(ktx.header.faceCount, 6);
  assert.equal(ktx.images.length, 6);
  assert.equal(ktx.images[0].face, 0);
  assert.equal(ktx.images[5].face, 5);
  assert.equal(ktx.images[0].byteLength, 16);
  // Each face carries its own pattern (slice s starts with (s+1)*10).
  assert.equal(ktx.images[3].imageData[0], 40);
  assert.equal(ktx.images[3].imageData[1], 80);

  // Texture arrays: parsed (2 slices) but the direct upload path rejects them by name.
  const array = buildSyntheticKtx2({ width: 2, height: 2, faceCount: 1, layerCount: 2, vkFormat: 37 });
  const parsedArray = ktx2.parseKtx2(new Uint8Array(array));
  assert.equal(parsedArray.images.length, 2);
  const { gl } = recordingGL();
  assert.throws(() => ktx2.createTextureFromKtx2(gl, parsedArray), /texture arrays/i);

  // ZSTD supercompression: parsed, but upload fails by name (we do not decompress).
  const zstd = buildSyntheticKtx2({ width: 2, height: 2, faceCount: 1, layerCount: 0, vkFormat: 37, scheme: 2 });
  const parsedZstd = ktx2.parseKtx2(new Uint8Array(zstd));
  assert.equal(parsedZstd.header.supercompressionScheme, 2);
  assert.throws(() => ktx2.createTextureFromKtx2(gl, parsedZstd), /ZSTD/);
});

test("selectTranscoderFormat prefers supported GPU formats and falls back to RGBA32", () => {
  const withS3tc = { getExtension: (n) => (n === "WEBGL_compressed_texture_s3tc" ? {} : null) };
  const none = { getExtension: () => null };
  const fallback = ktx2.selectTranscoderFormat(none, false);
  assert.equal(fallback.format, ktx2.TranscoderFormat.RGBA32);
  assert.equal(fallback.compressed, false);
  const bc1Plan = ktx2.selectTranscoderFormat(withS3tc, false);
  assert.equal(bc1Plan.format, ktx2.TranscoderFormat.BC1_RGB);
  assert.equal(bc1Plan.compressed, true);
  const bc3Plan = ktx2.selectTranscoderFormat(withS3tc, true);
  assert.equal(bc3Plan.format, ktx2.TranscoderFormat.BC3_RGBA);
  const forced = ktx2.selectTranscoderFormat(withS3tc, false, false);
  assert.equal(forced.format, ktx2.TranscoderFormat.RGBA32, "preferGpu=false falls back to RGBA32");
  // A context without getExtension must not crash detection.
  assert.equal(ktx2.selectTranscoderFormat({}, false).format, ktx2.TranscoderFormat.RGBA32);
});
