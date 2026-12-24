// Minimal GLB writer for fixtures: JSON chunk plus one binary chunk, 4-byte padded.
export function buildGlb(json, bin) {
  const pad4 = n => (n + 3) & ~3;
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = new Uint8Array(pad4(jsonBytes.byteLength)).fill(0x20);
  jsonPadded.set(jsonBytes);
  const binPadded = new Uint8Array(pad4(bin.byteLength));
  binPadded.set(bin);
  const total = 12 + 8 + jsonPadded.byteLength + 8 + binPadded.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded.byteLength, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonPadded, 20);
  const binStart = 20 + jsonPadded.byteLength;
  dv.setUint32(binStart, binPadded.byteLength, true); dv.setUint32(binStart + 4, 0x004e4942, true);
  out.set(binPadded, binStart + 8);
  return out;
}
