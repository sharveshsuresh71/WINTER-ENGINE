// KTX2 texture support for WINTER engine.
// Parses KTX2 container format, decodes texture data, and uploads to GPU.
// Supports KTX2 v2 format. Basis Universal (KHR_texture_basisu) transcoding
// requires the basisu WASM decoder; when not available, falls back gracefully.
//
// References:
//   KTX 2.0 Specification: https://github.khronos.org/KTX-Specification/
//   KHR_texture_basisu: https://github.khronos.org/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_texture_basisu/README.md

import './gl.js';

export interface Ktx2Header {
  identifier: Uint8Array;        // 12 bytes: 0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a
  vkFormat: number;
  vkType: number;
  vkTypeSize: number;
  pixelWidth: number;
  pixelHeight: number;
  pixelDepth: number;
  layerCount: number;
  faceCount: number;
  levelCount: number;
  supercompressionScheme: number;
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

export interface Ktx2Texture {
  header: Ktx2Header;
  dfd: Uint8Array;       // Data Format Descriptor
  kdf: Uint8Array;       // Key-Value Data
  images: Ktx2Image[];   // All image data
  isBasisu: boolean;     // true if supercompressionScheme indicates Basis Universal
  basisuImage?: Uint8Array;  // Transcoded Basis Universal data (if applicable)
}

const KTX2_FILE_IDENTIFIER = new Uint8Array([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);

// Supercompression scheme values
const SUPERCOMPRESSION_BASIS_LZ = 2;

/** Parse a KTX2 file from bytes. Returns a Ktx2Texture object. */
export function parseKtx2(bytes: Uint8Array): Ktx2Texture {
  // Validate identifier
  const identifier = bytes.subarray(0, 12);
  for (let i = 0; i < 12; i++) {
    if (identifier[i] !== KTX2_FILE_IDENTIFIER[i]) {
      throw new Error('Not a valid KTX2 file: bad identifier');
    }
  }

  let offset = 12;

  // Read header fields (all little-endian uint32)
  const readU32 = (off: number): number => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset + off, 4);
    return dv.getUint32(0, true);
  };

  const header: Ktx2Header = {
    identifier,
    vkFormat: readU32(offset),
    vkType: readU32(offset + 4),
    vkTypeSize: readU32(offset + 8),
    pixelWidth: readU32(offset + 12),
    pixelHeight: readU32(offset + 16),
    pixelDepth: readU32(offset + 20),
    layerCount: readU32(offset + 24),
    faceCount: readU32(offset + 28),
    levelCount: readU32(offset + 32),
    supercompressionScheme: readU32(offset + 36),
  };
  offset += 40; // 10 fields * 4 bytes

  // Read DFD (Data Format Descriptor)
  const dfdByteLength = readU32(offset); offset += 4;
  const dfd = bytes.subarray(offset, offset + dfdByteLength);
  offset += dfdByteLength;

  // Read KDF (Key-Value Data)
  const kvdByteLength = readU32(offset); offset += 4;
  const kvd = bytes.subarray(offset, offset + kvdByteLength);
  offset += kvdByteLength;

  // Parse images
  const images: Ktx2Image[] = [];
  const levelCount = header.levelCount;
  const layerCount = header.layerCount;
  const faceCount = header.faceCount;

  for (let level = 0; level < levelCount; level++) {
    // Compute mip dimensions
    const levelWidth = Math.max(1, header.pixelWidth >> level);
    const levelHeight = Math.max(1, header.pixelHeight >> level);
    const levelDepth = Math.max(1, header.pixelDepth >> level);

    for (let layer = 0; layer < layerCount; layer++) {
      for (let face = 0; face < faceCount; face++) {
        const faceLodSize = readU32(offset); offset += 4;
        const byteOffset = offset;
        const byteLength = faceLodSize;
        const imageData = bytes.subarray(byteOffset, byteOffset + byteLength);
        offset += byteLength;

        images.push({
          level,
          layer,
          face,
          width: levelWidth,
          height: levelHeight,
          depth: levelDepth,
          faceLodSize,
          byteOffset,
          byteLength,
          imageData,
        });
      }
    }
  }

  const isBasisu = header.supercompressionScheme === SUPERCOMPRESSION_BASIS_LZ;

  return {
    header,
    dfd,
    kdf: kvd,
    images,
    isBasisu,
    basisuImage: undefined,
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
  return ktx.images.find(img => img.level === level && img.layer === layer && img.face === face);
}

/**
 * Transcode Basis Universal (BasisLZ) texture data to RGBA.
 * This is a placeholder - real Basis Universal transcoding requires the basisu WASM decoder.
 * Returns null if transcoding is not available.
 */
export function transcodeBasisu(ktx: Ktx2Texture): Uint8Array | null {
  if (!ktx.isBasisu) return null;

  // Check if basisu decoder is available globally
  const basisDecoder = (globalThis as any).basisuDecoder;
  if (!basisDecoder || !basisDecoder.transcode) {
    console.warn('Basis Universal transcoder not available. Cannot decode KTX2 with Basis Universal compression.');
    return null;
  }

  // In a real implementation, this would call the Basis Universal decoder
  // For now, return null to indicate unsupported
  return null;
}

/** Create a GPU texture from a KTX2 texture object. */
export function createTextureFromKtx2(gl: WebGL2RenderingContext, ktx: Ktx2Texture): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('Failed to create WebGL texture');

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // For each mip level, upload the image data
  for (let level = 0; level < ktx.header.levelCount; level++) {
    const image = getImage(ktx, level, 0, 0);
    if (!image) continue;

    const [width, height] = getMipDimensions(ktx, level);

    // Try to transcode Basis Universal if needed
    let imageData = image.imageData;
    if (ktx.isBasisu) {
      const transcoded = transcodeBasisu(ktx);
      if (!transcoded) {
        console.warn('Cannot decode KTX2 Basis Universal texture at level', level);
        continue;
      }
      // In a real implementation, we'd parse the transcoded data here
      // For now, skip unsupported formats
      continue;
    }

    gl.texImage2D(
      gl.TEXTURE_2D,
      level,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      imageData
    );
  }

  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return texture;
}