// KTX2 texture support for the WINTER engine.
//
// Two loading paths, both verified against real toktx-generated files:
//   1. BasisLZ / UASTC / ETC1S / HDR (vkFormat VK_FORMAT_UNDEFINED, supercompressionScheme 2):
//      the container is parsed and transcoded by the official Basis Universal transcoder WASM
//      (assets/wasm/basis, Apache-2.0, the same build three.js ships). The transcoder exposes a
//      KTX2File container class, so level indexing, P-frame chains and dictionary handling stay
//      with the reference implementation instead of being re-derived here.
//   2. Direct formats (uncompressed RGBA8 etc., or GPU-compressed vkFormats with a matching
//      WebGL extension): parsed by parseKtx2 below, which follows the layout every KTX2 writer
//      actually emits (absolute DFD/KVD/SGD offsets at @48..79 and a 3x-u64 level index at @80 —
//      the same layout three.js's ktx-parse and the basis tools use).
//
// References:
//   KTX 2.0 Specification: https://github.khronos.org/KTX-Specification/
//   KHR_texture_basisu: https://github.khronos.org/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_texture_basisu/README.md
//   ktx-parse (layout reference): https://github.com/mrdoob/three.js/blob/dev/examples/jsm/libs/ktx-parse.module.js

import './gl.js';
import { initZstd, isZstdReady, decompressZstd, resetZstd } from './zstd.js';

const errText = (e: unknown) => (typeof e === 'string' ? e : (e as any)?.message ?? String(e));

// ZSTD decompressor instance (lazy-initialized)
let zstdDecompressor: { decompress: (data: Uint8Array) => Promise<Uint8Array> } | null = null;

/** Initialize ZSTD decompressor for KTX2 supercompression. */
export async function initKtx2Zstd(options: { factory?: any; wasmBinary?: Uint8Array; jsPath?: string; wasmPath?: string } = {}): Promise<void> {
  await initZstd(options);
  zstdDecompressor = { decompress: decompressZstd };
}

/** Check if ZSTD decompressor is ready. */
export function isKtx2ZstdReady(): boolean {
  return isZstdReady();
}

/** Reset ZSTD decompressor (tests). */
export function resetKtx2Zstd(): void {
  resetZstd();
  zstdDecompressor = null;
}

// ---------------------------------------------------------------------------
// Container types
// ---------------------------------------------------------------------------

export interface Ktx2Header {
  identifier: Uint8Array;        // 12 bytes: 0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A
  vkFormat: number;
  typeSize: number;
  pixelWidth: number;
  pixelHeight: number;
  pixelDepth: number;
  layerCount: number;
  faceCount: number;
  levelCount: number;
  supercompressionScheme: number;
  dfdOffset: number;
  dfdByteLength: number;
  kvdOffset: number;
  kvdByteLength: number;
  sgdOffset: number;
  sgdByteLength: number;
}

export interface Ktx2LevelMeta {
  byteOffset: number;
  byteLength: number;
  uncompressedByteLength: number;
}

export interface Ktx2Image {
  level: number;
  layer: number;
  face: number;
  width: number;
  height: number;
  depth: number;
  faceLodSize: number;
  byteOffset: number;
  byteLength: number;
  imageData: Uint8Array;
}

export interface Ktx2Dfd {
  vendorId: number;
  descriptorType: number;
  versionNumber: number;
  colorModel: number;
  colorPrimaries: number;
  transferFunction: number;   // 1 = linear, 2 = sRGB (KHR_DF_TRANSFER_*)
  flags: number;
}

export interface Ktx2Texture {
  header: Ktx2Header;
  dfd: Ktx2Dfd;
  dfdRaw: Uint8Array;       // Data Format Descriptor bytes
  kdf: Record<string, Uint8Array>; // Key-Value Data, parsed
  kdfRaw: Uint8Array;
  supercompressionGlobalData: Uint8Array | null;
  levels: Ktx2LevelMeta[];
  images: Ktx2Image[];   // All image data (level-major, then layer, then face)
  isBasisu: boolean;     // true when supercompressionScheme indicates Basis Universal
}

const KTX2_FILE_IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

// Supercompression scheme values (the ktx-parse/Basis enum: BASISLZ is 1, ZSTD is 2 — the
// pre-fix module had these backwards, so isBasisu never fired on real BasisLZ files).
export const KHR_SUPERCOMPRESSION_NONE = 0;
export const KHR_SUPERCOMPRESSION_BASIS_LZ = 1;
export const KHR_SUPERCOMPRESSION_ZSTD = 2;
export const KHR_SUPERCOMPRESSION_ZLIB = 3;
/** Alias kept for the module's historical export name. */
export const SUPERCOMPRESSION_BASIS_LZ = KHR_SUPERCOMPRESSION_BASIS_LZ;

// Vulkan format values used by the direct-upload path (exact enum values verified against the
// ktx-parse constant table). Anything not listed here throws a named error rather than guessing.
export const VK_FORMAT_UNDEFINED = 0;
export const VK_FORMAT_R8G8B8A8_UNORM = 37;
export const VK_FORMAT_R8G8B8A8_SRGB = 43;
export const VK_FORMAT_BC1_RGB_UNORM_BLOCK = 130;
export const VK_FORMAT_BC1_RGB_SRGB_BLOCK = 131;
export const VK_FORMAT_BC1_RGBA_UNORM_BLOCK = 132;
export const VK_FORMAT_BC1_RGBA_SRGB_BLOCK = 133;
export const VK_FORMAT_BC3_SRGB_BLOCK = 136;
export const VK_FORMAT_BC3_UNORM_BLOCK = 137;
export const VK_FORMAT_ETC2_R8G8B8_UNORM_BLOCK = 147;
export const VK_FORMAT_ETC2_R8G8B8_SRGB_BLOCK = 148;
export const VK_FORMAT_ETC2_R8G8B8A8_UNORM_BLOCK = 151;
export const VK_FORMAT_ETC2_R8G8B8A8_SRGB_BLOCK = 152;
export const VK_FORMAT_ASTC_4x4_UNORM_BLOCK = 157;
export const VK_FORMAT_ASTC_4x4_SRGB_BLOCK = 158;

/** Basis transcoder target formats (the official transcoder_texture_format enum values). */
export const TranscoderFormat = {
  ETC1_RGB: 0,
  ETC2_RGBA: 1,
  BC1_RGB: 2,
  BC3_RGBA: 3,
  BC4_R: 4,
  BC5_RG: 5,
  BC7_RGBA: 6,
  PVRTC1_4_RGB: 8,
  PVRTC1_4_RGBA: 9,
  ASTC_4x4_RGBA: 10,
  RGBA32: 13,
  RGB565: 14,
  BGR565: 15,
  RGBA4444: 16,
} as const;

// ---------------------------------------------------------------------------
// Container parser (direct / uncompressed formats)
// ---------------------------------------------------------------------------

/**
 * Parse a KTX2 file from bytes. Follows the layout every KTX2 writer emits: the 12-byte
 * identifier, then 17 u32/u64 header fields with absolute DFD/KVD/SGD offsets, then the level
 * index (3 u64 per level: byte offset, byte length, uncompressed byte length).
 * BasisLZ files parse too, but their level data is only meaningful through the transcoder
 * (see transcodeKtx2Basisu); `isBasisu` marks them.
 */
export function parseKtx2(bytes: Uint8Array): Ktx2Texture {
  if (bytes.length < 80) throw new Error('Not a valid KTX2 file: too short for a KTX2 header');
  for (let i = 0; i < 12; i++) {
    if (bytes[i] !== KTX2_FILE_IDENTIFIER[i]) {
      throw new Error('Not a valid KTX2 file: bad identifier');
    }
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (off: number): number => dv.getUint32(off, true);
  const u64 = (off: number): number => {
    const lo = dv.getUint32(off, true);
    const hi = dv.getUint32(off + 4, true);
    if (hi > 0x1fffff) throw new Error('Not a valid KTX2 file: 64-bit offset out of range');
    return lo + hi * 0x100000000;
  };

  const header: Ktx2Header = {
    identifier: bytes.subarray(0, 12),
    vkFormat: u32(12),
    typeSize: u32(16),
    pixelWidth: u32(20),
    pixelHeight: u32(24),
    pixelDepth: u32(28),
    layerCount: u32(32),
    faceCount: u32(36),
    levelCount: u32(40),
    supercompressionScheme: u32(44),
    dfdOffset: u32(48),
    dfdByteLength: u32(52),
    kvdOffset: u32(56),
    kvdByteLength: u32(60),
    sgdOffset: u64(64),
    sgdByteLength: u64(72),
  };

  // DFD (basic descriptor): blockSize u32, vendorId u16, descriptorType u16, versionNumber u16,
  // blockLength u16, colorModel u8, colorPrimaries u8, transferFunction u8, flags u8, then the
  // block/sample payload we do not need to walk in full.
  const dfdRaw = bytes.subarray(header.dfdOffset, header.dfdOffset + header.dfdByteLength);
  if (dfdRaw.length < 16) throw new Error('Not a valid KTX2 file: truncated data format descriptor');
  const dfdView = new DataView(dfdRaw.buffer, dfdRaw.byteOffset, dfdRaw.byteLength);
  const dfd: Ktx2Dfd = {
    vendorId: dfdView.getUint16(4, true),
    descriptorType: dfdView.getUint16(6, true),
    versionNumber: dfdView.getUint16(8, true),
    colorModel: dfdRaw[12],
    colorPrimaries: dfdRaw[13],
    transferFunction: dfdRaw[14],
    flags: dfdRaw[15],
  };

  // Key-Value Data: repeated { u32 length, null-terminated key, value bytes, 4-byte pad }.
  const kdfRaw = bytes.subarray(header.kvdOffset, header.kvdOffset + header.kvdByteLength);
  const kdf: Record<string, Uint8Array> = {};
  {
    let off = 0;
    const text = new TextDecoder();
    while (off + 4 <= kdfRaw.length) {
      const len = new DataView(kdfRaw.buffer, kdfRaw.byteOffset + off, 4).getUint32(0, true);
      if (len === 0 || off + 4 + len > kdfRaw.length) break;
      const entry = kdfRaw.subarray(off + 4, off + 4 + len);
      let keyEnd = 0;
      while (keyEnd < entry.length && entry[keyEnd] !== 0) keyEnd++;
      const key = text.decode(entry.subarray(0, keyEnd));
      kdf[key] = entry.subarray(keyEnd + 1);
      off += 4 + len;
      off += (4 - (off % 4)) % 4;
    }
  }

  const supercompressionGlobalData =
    header.sgdByteLength > 0 ? bytes.subarray(header.sgdOffset, header.sgdOffset + header.sgdByteLength) : null;

  // Level index: 3 u64 per level at @80 (offsets are absolute file offsets).
  const levelCount = header.levelCount;
  const levels: Ktx2LevelMeta[] = [];
  for (let i = 0; i < levelCount; i++) {
    const base = 80 + i * 24;
    if (base + 24 > bytes.length) throw new Error('Not a valid KTX2 file: truncated level index');
    levels.push({ byteOffset: u64(base), byteLength: u64(base + 8), uncompressedByteLength: u64(base + 16) });
  }

  // Image data per level/layer/face. Within a level the layerCount x faceCount slices are
  // contiguous and equal-sized (KTX2 requires uniform slices per level).
  const images: Ktx2Image[] = [];
  const slices = Math.max(1, header.layerCount) * Math.max(1, header.faceCount);
  for (let level = 0; level < levelCount; level++) {
    const meta = levels[level];
    if (meta.byteOffset + meta.byteLength > bytes.length) {
      throw new Error(`Not a valid KTX2 file: level ${level} data runs past the end of the file`);
    }
    if (meta.byteLength % slices !== 0) {
      throw new Error(`Not a valid KTX2 file: level ${level} data does not divide into ${slices} layer/face slices`);
    }
    const sliceLen = meta.byteLength / slices;
    const levelWidth = Math.max(1, header.pixelWidth >> level);
    const levelHeight = Math.max(1, header.pixelHeight >> level);
    const levelDepth = header.pixelDepth ? Math.max(1, header.pixelDepth >> level) : 0;
    for (let layer = 0; layer < Math.max(1, header.layerCount); layer++) {
      for (let face = 0; face < Math.max(1, header.faceCount); face++) {
        const idx = layer * Math.max(1, header.faceCount) + face;
        const byteOffset = meta.byteOffset + idx * sliceLen;
        images.push({
          level, layer, face,
          width: levelWidth, height: levelHeight, depth: levelDepth,
          faceLodSize: sliceLen,
          byteOffset, byteLength: sliceLen,
          imageData: bytes.subarray(byteOffset, byteOffset + sliceLen),
        });
      }
    }
  }

  return {
    header,
    dfd,
    dfdRaw,
    kdf,
    kdfRaw,
    supercompressionGlobalData,
    levels,
    images,
    isBasisu: header.supercompressionScheme === SUPERCOMPRESSION_BASIS_LZ || header.vkFormat === VK_FORMAT_UNDEFINED,
  };
}

/** Get image dimensions for a given level. */
export function getMipDimensions(ktx: Ktx2Texture, level: number): [number, number] {
  return [
    Math.max(1, ktx.header.pixelWidth >> level),
    Math.max(1, ktx.header.pixelHeight >> level),
  ];
}

/** Get image info for a given level, layer, and face. */
export function getImage(ktx: Ktx2Texture, level: number, layer: number, face: number): Ktx2Image | undefined {
  return ktx.images.find((img) => img.level === level && img.layer === layer && img.face === face);
}

// ---------------------------------------------------------------------------
// Basis Universal transcoder (the official WASM build, vendored in assets/wasm/basis)
// ---------------------------------------------------------------------------

export interface BasisInitOptions {
  /** Node injection: the BASIS factory function (e.g. createRequire(jsPath)(jsPath)). */
  factory?: (moduleOverrides: unknown) => Promise<any>;
  /** Explicit wasm bytes (required in Node when no factory-embedded loader can find them). */
  wasmBinary?: Uint8Array;
  /** Explicit module/wasm URLs or paths; overrides the built-in candidates. */
  jsPath?: string;
  wasmPath?: string;
}

let transcoderSingleton: any = null;

/** True when a Basis transcoder module has been initialized in this environment. */
export function isBasisTranscoderReady(): boolean {
  return transcoderSingleton !== null;
}

/** Drops the singleton (tests). WASM memory already allocated cannot be reclaimed portably. */
export function resetBasisTranscoder(): void {
  transcoderSingleton = null;
}

/**
 * Loads and initializes the official Basis Universal transcoder.
 *
 * Browser/editor/exported player: dynamically imports basis_transcoder.js next to the engine
 * (candidates: ../wasm/basis/ for the editor layout and ../assets/wasm/basis/ for the export
 * layout, both relative to this module) and feeds it the matching .wasm bytes.
 * Node (tests): pass `factory` (the UMD module's export) and `wasmBinary`.
 */
export async function initBasisTranscoder(options: BasisInitOptions = {}): Promise<any> {
  if (transcoderSingleton) return transcoderSingleton;
  let factory = options.factory;
  let wasmBinary = options.wasmBinary;

  const jsCandidates = options.jsPath
    ? [options.jsPath]
    : ['../wasm/basis/basis_transcoder.js', '../assets/wasm/basis/basis_transcoder.js']
        .map((rel) => new URL(rel, import.meta.url).toString());
  const wasmCandidates = options.wasmPath
    ? [options.wasmPath]
    : ['../wasm/basis/basis_transcoder.wasm', '../assets/wasm/basis/basis_transcoder.wasm']
        .map((rel) => new URL(rel, import.meta.url).toString());

  if (!factory) {
    if (typeof document === 'undefined') {
      throw new Error(
        'Basis Universal transcoder: no DOM to load a script from and no factory passed. ' +
        'In Node, pass { factory, wasmBinary } (the UMD module export plus the wasm bytes — see test/ktx2.test.js).'
      );
    }
    // The transcoder is a UMD script whose `var BASIS` only becomes global when loaded as a classic
    // script; dynamic import() would keep it module-scoped and unreachable. Inject a script tag.
    let lastErr: unknown = null;
    for (const js of jsCandidates) {
      try {
        await loadClassicScript(js);
        const candidate = (globalThis as any).BASIS;
        if (typeof candidate === 'function') { factory = candidate; break; }
        lastErr = new Error(`${js} loaded but did not define a global BASIS factory`);
      } catch (err) {
        lastErr = err;
      }
    }
    if (!factory) {
      throw new Error(
        'Basis Universal transcoder module not found. Ship basis_transcoder.js/.wasm next to the engine ' +
        `(npm run desktop:ui copies them; candidates: ${jsCandidates.join(', ')}). ` +
        `Last error: ${String((lastErr as Error)?.message ?? lastErr)}`
      );
    }
  }
  if (!wasmBinary) {
    let lastErr: unknown = null;
    for (const wasm of wasmCandidates) {
      try {
        const res = await fetch(wasm);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        wasmBinary = new Uint8Array(await res.arrayBuffer());
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!wasmBinary) {
      throw new Error(
        `Basis Universal transcoder WASM not found (candidates: ${wasmCandidates.join(', ')}). ` +
        `In Node, pass { wasmBinary }. Last error: ${String((lastErr as Error)?.message ?? lastErr)}`
      );
    }
  }

  const mod = await factory({ wasmBinary });
  if (!mod || typeof mod.initializeBasis !== 'function' || mod.KTX2File === undefined) {
    throw new Error('The Basis transcoder build is too old: it lacks initializeBasis/KTX2File. Update assets/wasm/basis.');
  }
  mod.initializeBasis();
  transcoderSingleton = mod;
  return mod;
}

export interface BasisTranscodedMip {
  data: Uint8Array;
  width: number;
  height: number;
}
export interface BasisTranscodedFace {
  mipmaps: BasisTranscodedMip[];
  width: number;
  height: number;
}
export interface BasisTranscodedTexture {
  faces: BasisTranscodedFace[];
  width: number;
  height: number;
  hasAlpha: boolean;
  dfdFlags: number;
  format: number;
  encoding: 'ETC1S' | 'UASTC' | 'UASTC_HDR';
}

export interface TranscodeOptions {
  /** Transcoder module (defaults to the initialized singleton). */
  module?: any;
  /** Transcoder target format; defaults to the universal RGBA32. */
  format?: number;
}

/**
 * Transcodes a KTX2 BasisLZ file (ETC1S / UASTC / UASTC-HDR) with the official transcoder.
 * Every (face, layer, mip) is transcoded; multi-layer levels concatenate layers per mip exactly
 * like the reference loaders do. Throws named errors for invalid files, unknown encodings and
 * transcode failures.
 */
export function transcodeKtx2Basisu(bytes: Uint8Array, options: TranscodeOptions = {}): BasisTranscodedTexture {
  const mod = options.module ?? transcoderSingleton;
  if (!mod || mod.KTX2File === undefined) {
    throw new Error('Basis transcoder is not initialized: call initBasisTranscoder() before transcoding KTX2 BasisLZ files');
  }
  const ktx = new mod.KTX2File(bytes);
  try {
    if (!ktx.isValid()) throw new Error('Not a valid or supported KTX2 file for the Basis transcoder');
    const encoding: BasisTranscodedTexture['encoding'] = ktx.isUASTC()
      ? 'UASTC'
      : ktx.isETC1S()
        ? 'ETC1S'
        : typeof ktx.isHDR === 'function' && ktx.isHDR()
          ? 'UASTC_HDR'
          : (() => { throw new Error('KTX2 file uses an unknown Basis encoding (not ETC1S, UASTC or HDR)'); })();
    const width = ktx.getWidth();
    const height = ktx.getHeight();
    const levelCount = ktx.getLevels();
    const faceCount = Math.max(1, ktx.getFaces() || 1);
    const layerCount = Math.max(1, ktx.getLayers() || 1);
    const hasAlpha = !!ktx.getHasAlpha();
    if (!width || !height || !levelCount) throw new Error('KTX2 file has invalid dimensions or level count');
    const format = options.format ?? TranscoderFormat.RGBA32;
    if (!ktx.startTranscoding()) throw new Error('Basis transcoder: startTranscoding failed');

    const faces: BasisTranscodedFace[] = [];
    for (let face = 0; face < faceCount; face++) {
      const mipmaps: BasisTranscodedMip[] = [];
      for (let mip = 0; mip < levelCount; mip++) {
        const layerBuffers: Uint8Array[] = [];
        let mipWidth = 0;
        let mipHeight = 0;
        for (let layer = 0; layer < layerCount; layer++) {
          const info = ktx.getImageLevelInfo(mip, layer, face);
          // getImageLevelInfo().width/height are the block-aligned dimensions (ETC1S pads to 4x4
          // blocks); origWidth/origHeight are the real image size the transcoder emits. Mipmapped
          // textures upload the real size — the same choice the reference loaders make.
          mipWidth = levelCount > 1 ? info.origWidth : info.width;
          mipHeight = levelCount > 1 ? info.origHeight : info.height;
          const size = ktx.getImageTranscodedSizeInBytes(mip, layer, face, format);
          const dst = new Uint8Array(size);
          if (!ktx.transcodeImage(dst, mip, layer, face, format, 0, -1, -1)) {
            throw new Error(`Basis transcode failed at mip ${mip}, layer ${layer}, face ${face}`);
          }
          if (format === TranscoderFormat.RGBA32 && size !== mipWidth * mipHeight * 4) {
            throw new Error(
              `Basis transcode produced ${size} bytes for mip ${mip} but ${mipWidth}x${mipHeight} RGBA32 needs ` +
              `${mipWidth * mipHeight * 4}; the container and transcoder disagree about this level`
            );
          }
          layerBuffers.push(dst);
        }
        const data = dstConcat(layerBuffers);
        mipmaps.push({ data, width: mipWidth, height: mipHeight });
      }
      faces.push({ mipmaps, width, height });
    }
    return { faces, width, height, hasAlpha, dfdFlags: ktx.getDFDFlags(), format, encoding };
  } finally {
    ktx.close();
    ktx.delete();
  }
}

function loadClassicScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(script);
  });
}

function dstConcat(buffers: Uint8Array[]): Uint8Array {
  if (buffers.length === 1) return buffers[0];
  let total = 0;
  for (const b of buffers) total += b.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const b of buffers) { out.set(b, off); off += b.byteLength; }
  return out;
}

// ---------------------------------------------------------------------------
// GPU format detection and selection
// ---------------------------------------------------------------------------

export interface CompressedFormatSupport {
  s3tc: boolean;
  s3tcSrgb: boolean;
  etc2: boolean;
  astc: boolean;
  bptc: boolean;
}

/** Detects which GPU compressed texture formats this context supports. */
export function detectCompressedFormats(gl: WebGL2RenderingContext): CompressedFormatSupport {
  const has = (name: string): boolean =>
    typeof gl.getExtension === 'function' && gl.getExtension(name) !== null;
  return {
    s3tc: has('WEBGL_compressed_texture_s3tc'),
    s3tcSrgb: has('WEBGL_compressed_texture_s3tc_srgb'),
    etc2: has('WEBGL_compressed_texture_etc') || has('WEBGL_compressed_texture_etc1'),
    astc: has('WEBGL_compressed_texture_astc'),
    bptc: has('WEBGL_compressed_texture_bptc'),
  };
}

export interface UploadPlan {
  format: number;          // TranscoderFormat value
  internalFormat: number;  // gl internalformat for texImage2D/compressedTexImage2D
  compressed: boolean;
}

/**
 * Chooses the transcode target: the best GPU-compressed format the context supports (BC7/BC3 or
 * BC1 for DXT, ASTC, ETC2), falling back to universal RGBA32 when none is available. This is the
 * "appropriate fallback to supported uncompressed formats" contract.
 */
export function selectTranscoderFormat(gl: WebGL2RenderingContext, hasAlpha: boolean, preferGpu = true): UploadPlan {
  const RGBA32: UploadPlan = { format: TranscoderFormat.RGBA32, internalFormat: 0x8058 /* RGBA8 */, compressed: false };
  if (!preferGpu) return RGBA32;
  const support = detectCompressedFormats(gl);
  if (support.bptc) return { format: TranscoderFormat.BC7_RGBA, internalFormat: 0x8e8c /* COMPRESSED_RGBA_BPTC_UNORM_EXT */, compressed: true };
  if (support.astc) return { format: TranscoderFormat.ASTC_4x4_RGBA, internalFormat: 0x93B0 /* COMPRESSED_RGBA_ASTC_4x4_KHR */, compressed: true };
  if (support.s3tc) {
    return hasAlpha
      ? { format: TranscoderFormat.BC3_RGBA, internalFormat: 0x83F3 /* COMPRESSED_RGBA_S3TC_DXT5_EXT */, compressed: true }
      : { format: TranscoderFormat.BC1_RGB, internalFormat: 0x83F0 /* COMPRESSED_RGB_S3TC_DXT1_EXT */, compressed: true };
  }
  if (support.etc2) {
    return hasAlpha
      ? { format: TranscoderFormat.ETC2_RGBA, internalFormat: 0x9278 /* COMPRESSED_RGBA8_ETC2_EAC */, compressed: true }
      : { format: TranscoderFormat.ETC1_RGB, internalFormat: 0x8D64 /* COMPRESSED_RGB_ETC1_WEBGL */, compressed: true };
  }
  return RGBA32;
}

// ---------------------------------------------------------------------------
// Texture creation
// ---------------------------------------------------------------------------

export interface CreateTextureOptions {
  /** Basis transcoder module; required (directly or via the singleton) for BasisLZ files. */
  module?: any;
  /** Force a transcoder target format instead of GPU detection. */
  transcoderFormat?: number;
  /** Set false to always transcode to RGBA32 (deterministic tests). */
  preferGpuCompressed?: boolean;
}

const CUBE_TARGETS = [
  0x8515, // TEXTURE_CUBE_MAP_POSITIVE_X
  0x8516, // NEGATIVE_X
  0x8517, // POSITIVE_Y
  0x8518, // NEGATIVE_Y
  0x8519, // POSITIVE_Z
  0x851A, // NEGATIVE_Z
];

function setSamplerParams(gl: WebGL2RenderingContext, target: number, mips: number): void {
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mips > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/**
 * Creates a GPU texture from parsed (non-Basis) KTX2 data. Uncompressed RGBA8/RGB8 uploads
 * directly; GPU-compressed vkFormats upload through their WebGL extension when present and throw
 * a named error naming the missing extension otherwise. BasisLZ data must go through
 * loadKtx2Bytes (the transcoder owns that container layout).
 */
export function createTextureFromKtx2(gl: WebGL2RenderingContext, ktx: Ktx2Texture, options: CreateTextureOptions = {}): WebGLTexture {
  if (ktx.isBasisu) {
    throw new Error('KTX2 file is BasisLZ-encoded: use loadKtx2Bytes with an initialized Basis transcoder');
  }
  const h = ktx.header;
  
  // Handle supercompression (ZSTD/ZLIB) - only ZSTD with decompressor is supported
  if (h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD || h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZLIB) {
    if (zstdDecompressor && h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD) {
      // For ZSTD decompression, we need async - use the async version
      throw new Error('ZSTD supercompression requires async loading. Use loadKtx2Bytes instead.');
    } else if (h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZLIB) {
      throw new Error(
        'KTX2 file uses ZLIB supercompression, which is not supported. ' +
        'Re-encode the file without supercompression (toktx --ktx2_no_zstd) or use ZSTD with a ZSTD decompressor.'
      );
    } else {
      throw new Error(
        `KTX2 file uses ${h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD ? 'ZSTD' : 'ZLIB'} supercompression, ` +
        'but no ZSTD decompressor is initialized. Call initKtx2Zstd() with a ZSTD WASM module, ' +
        'or re-encode the file without supercompression (toktx --ktx2_no_zstd) or as a BasisLZ file.'
      );
    }
  }
  if (h.layerCount > 1) {
    throw new Error(`KTX2 texture arrays (layerCount ${h.layerCount}) are not supported by the direct upload path; use a 2D or cubemap file`);
  }
  const isCube = h.faceCount === 6;
  const texture = gl.createTexture();
  if (!texture) throw new Error('Failed to create WebGL texture');
  const target0 = isCube ? CUBE_TARGETS[0] : gl.TEXTURE_2D;
  gl.bindTexture(isCube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, texture);

  const uncompressed = (internal: number) => {
    for (const image of ktx.images) {
      const target = isCube ? CUBE_TARGETS[image.face] : gl.TEXTURE_2D;
      gl.texImage2D(target, image.level, internal, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.imageData);
    }
  };

  switch (h.vkFormat) {
    case VK_FORMAT_R8G8B8A8_UNORM:
      uncompressed(0x8058 /* RGBA8 */);
      break;
    case VK_FORMAT_R8G8B8A8_SRGB: {
      uncompressed(0x8051 /* SRGB8_ALPHA8 */);
      if (gl.getError() !== gl.NO_ERROR) {
        // ANGLE's Vulkan/SwiftShader backend rejects SRGB8_ALPHA8 uploads with INVALID_OPERATION
        // even though the format is core WebGL2 (verified: 1x1 uploads fail on both backends'
        // software paths). Fall back to plain RGBA8: the texture loads and samples the raw
        // sRGB-encoded bytes instead of hardware-decoded linear values. loadKtx2Bytes reports
        // which behavior happened via info.srgbFallback.
        uncompressed(0x8058 /* RGBA8 */);
        const fallbackErr = gl.getError();
        if (fallbackErr !== gl.NO_ERROR) {
          throw new Error(`KTX2 sRGB upload failed and the RGBA8 fallback also failed (GL error ${fallbackErr})`);
        }
        lastSrgbFallback = true;
      }
      break;
    }
    default: {
      // GPU-compressed direct formats.
      const support = detectCompressedFormats(gl);
      const plan = compressedUploadPlan(h.vkFormat, support);
      if (!plan) {
        throw new Error(
          `Unsupported KTX2 vkFormat ${h.vkFormat}: no upload path (uncompressed RGBA8/sRGB or an extension-backed ` +
          `BC1/BC3/ETC2/ASTC format with its WebGL extension present)`
        );
      }
      for (const image of ktx.images) {
        const target = isCube ? CUBE_TARGETS[image.face] : gl.TEXTURE_2D;
        gl.compressedTexImage2D(target, image.level, plan.internalFormat, image.width, image.height, 0, image.imageData);
      }
      break;
    }
  }

  setSamplerParams(gl, target0, h.levelCount);
  gl.bindTexture(isCube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, null);
  return texture;
}

/** Async version that supports ZSTD supercompression decompression. */
export async function createTextureFromKtx2Async(gl: WebGL2RenderingContext, ktx: Ktx2Texture, options: CreateTextureOptions = {}): Promise<WebGLTexture> {
  if (ktx.isBasisu) {
    throw new Error('KTX2 file is BasisLZ-encoded: use loadKtx2Bytes with an initialized Basis transcoder');
  }
  const h = ktx.header;
  
  // Handle supercompression (ZSTD/ZLIB) if ZSTD decompressor is available
  if (h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD || h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZLIB) {
    if (zstdDecompressor && h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD) {
      // Decompress each level's image data
      for (const image of ktx.images) {
        try {
          const decompressed = await zstdDecompressor.decompress(image.imageData);
          image.imageData = decompressed;
        } catch (e) {
          throw new Error(`Failed to decompress ZSTD level ${image.level}: ${errText(e)}`);
        }
      }
      // Mark as decompressed so we can proceed with normal upload
      (h as any).supercompressionScheme = KHR_SUPERCOMPRESSION_NONE;
    } else if (h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZLIB) {
      throw new Error(
        'KTX2 file uses ZLIB supercompression, which is not supported. ' +
        'Re-encode the file without supercompression (toktx --ktx2_no_zstd) or use ZSTD with a ZSTD decompressor.'
      );
    } else {
      throw new Error(
        `KTX2 file uses ${h.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD ? 'ZSTD' : 'ZLIB'} supercompression, ` +
        'but no ZSTD decompressor is initialized. Call initKtx2Zstd() with a ZSTD WASM module, ' +
        'or re-encode the file without supercompression (toktx --ktx2_no_zstd) or as a BasisLZ file.'
      );
    }
  }
  if (h.layerCount > 1) {
    throw new Error(`KTX2 texture arrays (layerCount ${h.layerCount}) are not supported by the direct upload path; use a 2D or cubemap file`);
  }
  const isCube = h.faceCount === 6;
  const texture = gl.createTexture();
  if (!texture) throw new Error('Failed to create WebGL texture');
  const target0 = isCube ? CUBE_TARGETS[0] : gl.TEXTURE_2D;
  gl.bindTexture(isCube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, texture);

  const uncompressed = (internal: number) => {
    for (const image of ktx.images) {
      const target = isCube ? CUBE_TARGETS[image.face] : gl.TEXTURE_2D;
      gl.texImage2D(target, image.level, internal, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.imageData);
    }
  };

  switch (h.vkFormat) {
    case VK_FORMAT_R8G8B8A8_UNORM:
      uncompressed(0x8058 /* RGBA8 */);
      break;
    case VK_FORMAT_R8G8B8A8_SRGB: {
      uncompressed(0x8051 /* SRGB8_ALPHA8 */);
      if (gl.getError() !== gl.NO_ERROR) {
        uncompressed(0x8058 /* RGBA8 */);
        const fallbackErr = gl.getError();
        if (fallbackErr !== gl.NO_ERROR) {
          throw new Error(`KTX2 sRGB upload failed and the RGBA8 fallback also failed (GL error ${fallbackErr})`);
        }
        lastSrgbFallback = true;
      }
      break;
    }
    default: {
      const support = detectCompressedFormats(gl);
      const plan = compressedUploadPlan(h.vkFormat, support);
      if (!plan) {
        throw new Error(
          `Unsupported KTX2 vkFormat ${h.vkFormat}: no upload path (uncompressed RGBA8/sRGB or an extension-backed ` +
          `BC1/BC3/ETC2/ASTC format with its WebGL extension present)`
        );
      }
      for (const image of ktx.images) {
        const target = isCube ? CUBE_TARGETS[image.face] : gl.TEXTURE_2D;
        gl.compressedTexImage2D(target, image.level, plan.internalFormat, image.width, image.height, 0, image.imageData);
      }
      break;
    }
  }

  setSamplerParams(gl, target0, h.levelCount);
  gl.bindTexture(isCube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, null);
  return texture;
}

function compressedUploadPlan(vkFormat: number, support: CompressedFormatSupport): UploadPlan | null {
  switch (vkFormat) {
    case VK_FORMAT_BC1_RGB_UNORM_BLOCK:
      return support.s3tc ? { format: -1, internalFormat: 0x83F0, compressed: true } : null;
    case VK_FORMAT_BC1_RGB_SRGB_BLOCK:
      return support.s3tcSrgb ? { format: -1, internalFormat: 0x84F0 /* COMPRESSED_SRGB_S3TC_DXT1_EXT */, compressed: true } : null;
    case VK_FORMAT_BC1_RGBA_UNORM_BLOCK:
      return support.s3tc ? { format: -1, internalFormat: 0x83F1 /* COMPRESSED_RGBA_S3TC_DXT1_EXT */, compressed: true } : null;
    case VK_FORMAT_BC1_RGBA_SRGB_BLOCK:
      return support.s3tcSrgb ? { format: -1, internalFormat: 0x84F1 /* COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT */, compressed: true } : null;
    case VK_FORMAT_BC3_UNORM_BLOCK:
      return support.s3tc ? { format: -1, internalFormat: 0x83F3, compressed: true } : null;
    case VK_FORMAT_BC3_SRGB_BLOCK:
      return support.s3tcSrgb ? { format: -1, internalFormat: 0x84F3 /* COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT */, compressed: true } : null;
    case VK_FORMAT_ETC2_R8G8B8_UNORM_BLOCK:
      return support.etc2 ? { format: -1, internalFormat: 0x9274 /* COMPRESSED_RGB8_ETC2 */, compressed: true } : null;
    case VK_FORMAT_ETC2_R8G8B8_SRGB_BLOCK:
      return support.etc2 ? { format: -1, internalFormat: 0x9275 /* COMPRESSED_SRGB8_ETC2 */, compressed: true } : null;
    case VK_FORMAT_ETC2_R8G8B8A8_UNORM_BLOCK:
      return support.etc2 ? { format: -1, internalFormat: 0x9278, compressed: true } : null;
    case VK_FORMAT_ETC2_R8G8B8A8_SRGB_BLOCK:
      return support.etc2 ? { format: -1, internalFormat: 0x9279 /* COMPRESSED_SRGB8_ALPHA8_ETC2_EAC */, compressed: true } : null;
    case VK_FORMAT_ASTC_4x4_UNORM_BLOCK:
      return support.astc ? { format: -1, internalFormat: 0x93B0, compressed: true } : null;
    case VK_FORMAT_ASTC_4x4_SRGB_BLOCK:
      return support.astc ? { format: -1, internalFormat: 0x93D9 /* COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR */, compressed: true } : null;
    default:
      return null;
  }
}

/**
 * Full pipeline: bytes in, GPU texture out. BasisLZ files are transcoded with the official
 * transcoder (initialized singleton or options.module); everything else goes through parseKtx2
 * + createTextureFromKtx2. Returns the texture plus what was decoded (for diagnostics/tests).
 */
// Transcoder target format -> gl internalformat for the upload pass.
const FORMAT_INTERNAL: Record<number, number> = {
  [TranscoderFormat.RGBA32]: 0x8058, // RGBA8
  [TranscoderFormat.BC1_RGB]: 0x83F0, // COMPRESSED_RGB_S3TC_DXT1_EXT
  [TranscoderFormat.BC3_RGBA]: 0x83F3, // COMPRESSED_RGBA_S3TC_DXT5_EXT
  [TranscoderFormat.ETC1_RGB]: 0x8D64, // COMPRESSED_RGB_ETC1_WEBGL
  [TranscoderFormat.ETC2_RGBA]: 0x9278, // COMPRESSED_RGBA8_ETC2_EAC
  [TranscoderFormat.ASTC_4x4_RGBA]: 0x93B0, // COMPRESSED_RGBA_ASTC_4x4_KHR
};

export async function loadKtx2Bytes(gl: WebGL2RenderingContext, bytes: Uint8Array, options: CreateTextureOptions = {}): Promise<{ texture: WebGLTexture; info: unknown }> {
  // Peek at vkFormat to route: VK_FORMAT_UNDEFINED (0) means the Basis container.
  if (bytes.length >= 80) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const vkFormat = view.getUint32(12, true);
    const scheme = view.getUint32(44, true);
    if (vkFormat === VK_FORMAT_UNDEFINED || scheme === SUPERCOMPRESSION_BASIS_LZ) {
      const mod = options.module ?? transcoderSingleton;
      if (!mod) {
        throw new Error('Basis Universal transcoder not initialized: call initBasisTranscoder() before loading BasisLZ files');
      }
      let plan: UploadPlan;
      if (options.transcoderFormat !== undefined) {
        const internal = FORMAT_INTERNAL[options.transcoderFormat];
        if (internal === undefined) throw new Error(`Unsupported transcoder format ${options.transcoderFormat}`);
        plan = { format: options.transcoderFormat, internalFormat: internal, compressed: options.transcoderFormat !== TranscoderFormat.RGBA32 };
      } else {
        // hasAlpha picks BC1 vs BC3; read it from the container metadata (no full transcode).
        let hasAlpha = false;
        if (mod && options.preferGpuCompressed !== false) {
          try {
            const probe = new mod.KTX2File(bytes);
            hasAlpha = !!probe.getHasAlpha();
            probe.close();
            probe.delete();
          } catch {
            hasAlpha = false;
          }
        }
        plan = selectTranscoderFormat(gl, hasAlpha, options.preferGpuCompressed !== false);
      }
      const transcoded = transcodeKtx2Basisu(bytes, { module: mod, format: plan.format });
      const texture = uploadTranscoded(gl, transcoded, plan);
      return { texture, info: { kind: 'basis', encoding: transcoded.encoding, format: plan.format, width: transcoded.width, height: transcoded.height, levels: transcoded.faces[0].mipmaps.length } };
    }
  }
  const parsed = parseKtx2(bytes);
  
  // Check for ZSTD supercompression and use async version if needed
  if (parsed.header.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD && zstdDecompressor) {
    lastSrgbFallback = false;
    const texture = await createTextureFromKtx2Async(gl, parsed, options);
    return {
      texture,
      info: {
        kind: 'direct',
        vkFormat: parsed.header.vkFormat,
        width: parsed.header.pixelWidth,
        height: parsed.header.pixelHeight,
        levels: parsed.header.levelCount,
        srgbFallback: lastSrgbFallback,
      },
    };
  }
  
  lastSrgbFallback = false;
  const texture = createTextureFromKtx2(gl, parsed, options);
  return {
    texture,
    info: {
      kind: 'direct',
      vkFormat: parsed.header.vkFormat,
      width: parsed.header.pixelWidth,
      height: parsed.header.pixelHeight,
      levels: parsed.header.levelCount,
      srgbFallback: lastSrgbFallback,
    },
  };
}

// Set by createTextureFromKtx2 when an sRGB upload had to fall back to RGBA8 (driver rejects
// SRGB8_ALPHA8); consumed by loadKtx2Bytes for the returned info.
let lastSrgbFallback = false;

function uploadTranscoded(gl: WebGL2RenderingContext, tex: BasisTranscodedTexture, plan: UploadPlan): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('Failed to create WebGL texture');
  const isCube = tex.faces.length === 6;
  gl.bindTexture(isCube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, texture);
  for (let face = 0; face < tex.faces.length; face++) {
    const target = isCube ? CUBE_TARGETS[face] : gl.TEXTURE_2D;
    const mipmaps = tex.faces[face].mipmaps;
    for (let mip = 0; mip < mipmaps.length; mip++) {
      const { data, width, height } = mipmaps[mip];
      if (plan.compressed) {
        gl.compressedTexImage2D(target, mip, plan.internalFormat, width, height, 0, data);
      } else {
        gl.texImage2D(target, mip, plan.internalFormat, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      }
    }
  }
  setSamplerParams(gl, isCube ? CUBE_TARGETS[0] : gl.TEXTURE_2D, tex.faces[0].mipmaps.length);
  gl.bindTexture(isCube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D, null);
  return texture;
}
