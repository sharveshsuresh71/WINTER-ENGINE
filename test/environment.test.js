// HDR parser and half-float conversion unit tests. These exercise the pure decoding logic in
// src/render/environment.ts (compiled to dist/) without a GPU: RGBE flat and run-length-encoded
// scanlines against known pixel values, and IEEE 754 half-float encoding used for the HDR upload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHdr, floatToHalf } from "../dist/render/environment.js";

// Decode a half-float (uint16) back to a JS number, for round-trip checks.
function halfToFloat(h) {
  const sign = (h & 0x8000) ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const mant = h & 0x3ff;
  if (exp === 0) return sign * (mant / 1024) * Math.pow(2, -14);   // subnormal / zero
  if (exp === 0x1f) return mant ? NaN : sign * Infinity;            // NaN / Inf
  return sign * (1 + mant / 1024) * Math.pow(2, exp - 15);
}

function near(a, b, eps) { return Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)); }

test("floatToHalf encodes exact half-float bit patterns for clean values", () => {
  assert.equal(floatToHalf(0), 0x0000);
  assert.equal(floatToHalf(1), 0x3c00);
  assert.equal(floatToHalf(0.5), 0x3800);
  assert.equal(floatToHalf(2), 0x4000);
  assert.equal(floatToHalf(0.25), 0x3400);
  assert.equal(floatToHalf(-1), 0xbc00);
});

test("floatToHalf round-trips exactly representable values bit-for-bit", () => {
  for (const v of [1.5, 7.25, 100, 12.5, -3.75, 0.5, 2, -1, 0.25, 4]) {
    assert.equal(halfToFloat(floatToHalf(v)), v, `exact round-trip failed for ${v}`);
  }
});

test("floatToHalf round-trips arbitrary values within half-float precision", () => {
  for (const v of [0.1, 0.3, 1 / 3, 7.7, -2.55, 123.456]) {
    const rt = halfToFloat(floatToHalf(v));
    assert.ok(near(rt, v, 2 ** -9), `round-trip ${v} -> ${rt}`);
  }
});

test("floatToHalf saturates overflow to infinity and keeps the max finite value", () => {
  assert.equal(floatToHalf(70000), 0x7c00);            // beyond max half -> +Inf
  assert.equal(floatToHalf(-70000), 0xfc00);           // -> -Inf
  assert.ok(near(halfToFloat(floatToHalf(65504)), 65504, 2 ** -9)); // max finite half round-trips
});

function hdrHeader(width, height) {
  const text = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  return new TextEncoder().encode(text);
}

test("parseHdr decodes flat (non-RLE) scanlines, de-interleaving RGBE correctly", () => {
  const width = 2, height = 2;
  const header = hdrHeader(width, height);
  // Interleaved RGBE per pixel (R G B E). Exponent 136 => scale 2^0 = 1; 137 => scale 2^1 = 2.
  const pixels = [
    [100, 150, 200, 136],   // -> (100, 150, 200)
    [255, 0, 0, 136],       // -> (255, 0, 0)
    [0, 255, 0, 137],       // -> (0, 510, 0)
    [128, 128, 128, 136],   // -> (128, 128, 128)
  ];
  const body = new Uint8Array(width * height * 4);
  pixels.forEach((p, i) => body.set(p, i * 4));
  const data = new Uint8Array(header.length + body.length);
  data.set(header, 0);
  data.set(body, header.length);

  const img = parseHdr(data);
  assert.equal(img.width, width);
  assert.equal(img.height, height);
  // Row-major interleaved output. The old parser re-read scanline 0 for every row and indexed the
  // interleaved bytes as planar; this asserts both are fixed.
  const expected = [100, 150, 200, 255, 0, 0, 0, 510, 0, 128, 128, 128];
  assert.deepEqual(Array.from(img.data), expected);
});

test("parseHdr decodes run-length-encoded scanlines", () => {
  const width = 4, height = 1;
  const header = hdrHeader(width, height);
  // RLE: 4-byte header (02 02 len_hi len_lo) then 4 component planes, each a literal run.
  // A literal run is a code byte c (<=128) followed by c+1 literal bytes; code 3 => 4 literals.
  // Width 4 has a low length byte of 0x00, which the old (broken) RLE guard rejected outright.
  const rle = [
    0x02, 0x02, 0x00, 0x04,        // run-length header, length = width = 4
    0x03, 10, 40, 70, 100,         // R plane, literal run of 4
    0x03, 20, 50, 80, 110,         // G plane
    0x03, 30, 60, 90, 120,         // B plane
    0x03, 136, 136, 136, 136,      // E plane (exponent 136 => scale 1)
  ];
  const body = new Uint8Array(rle);
  const data = new Uint8Array(header.length + body.length);
  data.set(header, 0);
  data.set(body, header.length);

  const img = parseHdr(data);
  assert.equal(img.width, width);
  assert.equal(img.height, height);
  const expected = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
  assert.deepEqual(Array.from(img.data), expected);
});

test("parseHdr decodes an RLE run marker (repeated byte)", () => {
  const width = 4, height = 1;
  const header = hdrHeader(width, height);
  // A run marker is a code byte > 128 followed by one value byte: the value is repeated
  // (code - 128) times. Code 0x84 (132) => 132 - 128 = 4 copies of the next byte (0x0A = 10).
  const rle = [
    0x02, 0x02, 0x00, 0x04,
    0x84, 0x0A,                    // R plane: run of four 0x0A bytes  (10,10,10,10)
    0x03, 20, 50, 80, 110,         // G plane literal run (code 3 => 4 literals)
    0x03, 30, 60, 90, 120,         // B plane literal run
    0x03, 136, 136, 136, 136,      // E plane literal run
  ];
  const body = new Uint8Array(rle);
  const data = new Uint8Array(header.length + body.length);
  data.set(header, 0);
  data.set(body, header.length);

  const img = parseHdr(data);
  const expected = [10, 20, 30, 10, 50, 60, 10, 80, 90, 10, 110, 120];
  assert.deepEqual(Array.from(img.data), expected);
});

test("parseHdr rejects a file without the RADIANCE magic", () => {
  const data = new TextEncoder().encode("NOT AN HDR FILE\n\n-Y 1 +X 1\n");
  assert.throws(() => parseHdr(data), /RADIANCE/);
});

test("parseHdr rejects a missing resolution line", () => {
  const data = new TextEncoder().encode("#?RADIANCE\n\nno-resolution-here\n");
  assert.throws(() => parseHdr(data), /resolution/);
});
