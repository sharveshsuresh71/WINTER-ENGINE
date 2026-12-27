// Reads the joint names and parent indices from an Ozz skeleton archive. The runtime (ozz.wasm) does not
// expose either, so they are read from the file. Layout, from vendor/native/ozz-animation
// (skeleton.cc, archive.cc, archive.h):
//   u8 endianness (0 big, 1 little), 13-byte tag "ozz-skeleton\0", u32 version (2),
//   i32 jointCount, i32 namesBytes, namesBytes of NUL-terminated names, jointCount i16 parents.
// Anything else is refused rather than guessed at.

export interface SkeletonArchive {
  names: string[];
  parents: number[];   // -1 for a root
}

const TAG = "ozz-skeleton\0";

export function readSkeletonArchive(bytes: Uint8Array): SkeletonArchive {
  if (bytes.byteLength < 26) throw new RangeError("not an Ozz skeleton archive: too short");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endianness = dv.getUint8(0);
  if (endianness !== 0 && endianness !== 1) throw new RangeError(`not an Ozz skeleton archive: endianness ${endianness}`);
  const little = endianness === 1;
  const tag = String.fromCharCode(...bytes.subarray(1, 1 + TAG.length));
  if (tag !== TAG) throw new RangeError("not an Ozz skeleton archive: the tag is not ozz-skeleton");
  const version = dv.getUint32(14, little);
  if (version !== 2) throw new RangeError(`unsupported Ozz skeleton version ${version}`);
  const jointCount = dv.getInt32(18, little);
  const namesBytes = dv.getInt32(22, little);
  if (jointCount < 0 || namesBytes < 0 || 26 + namesBytes + jointCount * 2 > bytes.byteLength) {
    throw new RangeError("Ozz skeleton archive is truncated");
  }
  const raw = bytes.subarray(26, 26 + namesBytes);
  const names: string[] = [];
  let start = 0;
  for (let i = 0; i < raw.length && names.length < jointCount; i++) {
    if (raw[i] === 0) {
      names.push(String.fromCharCode(...raw.subarray(start, i)));
      start = i + 1;
    }
  }
  if (names.length !== jointCount) throw new RangeError("Ozz skeleton archive has fewer names than joints");
  const parents: number[] = [];
  const base = 26 + namesBytes;
  for (let j = 0; j < jointCount; j++) parents.push(dv.getInt16(base + j * 2, little));
  for (let j = 0; j < jointCount; j++) {
    const p = parents[j]!;
    if (p !== -1 && (p < 0 || p >= j)) throw new RangeError(`Ozz joint ${j} has parent ${p}; parents must come before their children`);
  }
  return { names, parents };
}
