// HDR / Image-Based Lighting for WINTER engine.
//
// Pipeline:
//   1. Load an RGBE (.hdr) equirectangular environment map.
//   2. Convert equirectangular -> cubemap (radiance).
//   3. Convolve irradiance cubemap (diffuse lighting).
//   4. Prefiltered specular environment map with mip levels per roughness.
//   5. BRDF integration LUT (specular IBL).
//
// All steps are pure WebGL 2 render-to-texture passes; the result is a set of
// GPU textures bound by the PBR shader. If any step fails, the engine falls
// back to the existing flat ambient term so nothing crashes.

import { createProgram, solidTexture } from "./gl.js";
import { perspective, lookAt } from "./math.js";

// ---------------------------------------------------------------------------
// HDR (RGBE) parser
// ---------------------------------------------------------------------------

export interface HdrImage {
    width: number;
    height: number;
    data: Float32Array; // r,g,b per pixel, linear
}

/** Encode a 32-bit float as an IEEE 754 half-float (16-bit) stored in a Uint16. */
export function floatToHalf(value: number): number {
    const f32 = new Float32Array(1);
    f32[0] = value;
    const bits = new Int32Array(f32.buffer)[0];
    const sign = (bits >> 16) & 0x8000;
    let exp = (bits >> 23) & 0xff;
    let mant = bits & 0x7fffff;
    if (exp === 0xff) {
        // Inf or NaN.
        return sign | 0x7c00 | (mant ? 0x200 : 0);
    }
    exp = exp - 127 + 15;
    if (exp >= 0x1f) return sign | 0x7c00; // overflow -> Inf
    if (exp <= 0) {
        if (exp < -10) return sign; // underflow -> 0
        mant |= 0x800000;
        const shift = 14 - exp;
        const half = sign | (mant >> shift);
        // Round to nearest even.
        return (mant >> (shift - 1)) & 1 ? half + 1 : half;
    }
    const half = sign | (exp << 10) | (mant >> 13);
    return (mant >> 12) & 1 ? half + 1 : half;
}

/** Parse an RGBE (.hdr) image into { width, height, data: Float32Array(r,g,b,...) }. */
export async function loadHdr(url: string): Promise<HdrImage> {
    const response = await fetch(url);
    if (!response.ok)
        throw new Error(`HDR load failed: ${response.status} ${response.statusText} for ${url}`);
    const buffer = await response.arrayBuffer();
    return parseHdr(new Uint8Array(buffer));
}

const STRING_CHARACTER = 10; // '\n'

/** Parse raw RGBE (.hdr) bytes. Exported for direct testing of flat and RLE scanline decoding. */
export function parseHdr(data: Uint8Array): HdrImage {
    let offset = 0;
    function nextNewLine(): string {
        let p = offset;
        while (p < data.length && data[p] !== STRING_CHARACTER) p++;
        const str = new TextDecoder("ascii").decode(data.subarray(offset, p));
        offset = p + 1;
        return str;
    }

    // Magic: starts with ?RADIANCE or #?RADIANCE
    const first = nextNewLine().trim();
    if (!first.startsWith("#?RADIANCE") && !first.startsWith("?RADIANCE"))
        throw new Error("Not an RGBE HDR file: missing ?RADIANCE magic");

    // Skip header lines until blank line.
    while (true) {
        const line = nextNewLine().trim();
        if (line.length === 0) break;
    }

    // Resolution line: e.g. "-Y 480 +X 640"
    const resLine = nextNewLine().trim();
    const m = /(-Y\s+(\d+)\s*\+X\s+(\d+))|(\+X\s+(\d+)\s*-Y\s+(\d+))/.exec(resLine);
    if (!m)
        throw new Error("HDR header missing resolution line");
    const height = Number(m[2] ?? m[5]);
    const width = Number(m[3] ?? m[6]);
    if (!width || !height)
        throw new Error("HDR header has invalid resolution");

    const numPixels = width * height;
    const floatData = new Float32Array(numPixels * 3);

    let ptr = offset;
    let idx = 0;
    for (let y = 0; y < height; y++) {
        // Every scanline is normalised into a planar array [R*width | G*width | B*width | E*width]
        // whether the source is run-length encoded or flat, so one decode loop below handles both.
        const scanline: number[] = [];
        // Per the RGBE spec an RLE scanline opens with 0x02 0x02 followed by the 16-bit
        // big-endian pixel count, which must equal the image width. (The previous extra guards on
        // the length bytes - a (0x20,0x90) range plus a high-bit test - rejected every common
        // width: 512/1024/2048/4096 all have a low length byte of 0x00, so RLE was never detected
        // and real run-length-encoded files were mis-parsed as flat.) A flat scanline coincidentally
        // starting with 0x02 0x02 whose following bytes encode exactly the width does not occur in
        // canonical RGBE data, which is why the format allows this test.
        const runLen = ((data[ptr + 2] << 8) | data[ptr + 3]) & 0xffff;
        const isRle = data[ptr] === 0x02 && data[ptr + 1] === 0x02 && runLen === width;
        if (isRle) {
            ptr += 4; // skip the 4-byte run-length header
            for (let comp = 0; comp < 4; comp++) {
                let i = 0;
                while (i < width) {
                    const code = data[ptr++];
                    if (code > 128) {
                        // Run marker: the next byte is repeated (code - 128) times.
                        const val = data[ptr++];
                        const count = Math.min(code - 128, width - i);
                        for (let c = 0; c < count; c++) scanline.push(val);
                        i += count;
                    } else {
                        // Literal run: code + 1 literal bytes follow.
                        const count = Math.min(code + 1, width - i);
                        for (let c = 0; c < count; c++) scanline.push(data[ptr++]);
                        i += count;
                    }
                }
            }
        } else {
            // Flat scanline: width*4 interleaved bytes (R0 G0 B0 E0 R1 G1 B1 E1 ...). De-interleave
            // into planar order. The read cursor advances past this scanline; it is never reset.
            const start = ptr;
            for (let c = 0; c < 4; c++)
                for (let x = 0; x < width; x++)
                    scanline.push(data[start + x * 4 + c]);
            ptr = start + width * 4;
        }

        for (let x = 0; x < width; x++) {
            const r = scanline[x];
            const g = scanline[width + x];
            const b = scanline[2 * width + x];
            const e = scanline[3 * width + x];
            const f = Math.pow(2.0, e - 136.0);
            floatData[idx++] = r * f;
            floatData[idx++] = g * f;
            floatData[idx++] = b * f;
        }
    }

    return { width, height, data: floatData };
}

// ---------------------------------------------------------------------------
// Cube-map face cameras
// ---------------------------------------------------------------------------

interface CubeFace { target: [number, number, number]; up: [number, number, number]; }

const CUBE_FACES: CubeFace[] = [
    { target: [1, 0, 0], up: [0, -1, 0] },   // +X
    { target: [-1, 0, 0], up: [0, -1, 0] },  // -X
    { target: [0, 1, 0], up: [0, 0, 1] },    // +Y
    { target: [0, -1, 0], up: [0, 0, -1] },  // -Y
    { target: [0, 0, 1], up: [0, -1, 0] },   // +Z
    { target: [0, 0, -1], up: [0, -1, 0] },  // -Z
];

// ---------------------------------------------------------------------------
// Full-screen quad helpers
// ---------------------------------------------------------------------------

const FULLSCREEN_VS = `#version 300 es
layout(location = 0) in vec4 aPosition;
out vec2 vUv;
void main() {
  gl_Position = aPosition;
  vUv = aPosition.xy * 0.5 + 0.5;
}`;
const FULLSCREEN_QUAD = new Float32Array([-1, -1, 0, 1, 1, -1, 0, 1, -1, 1, 0, 1, 1, 1, 0, 1]);

function createFullscreenVAO(gl: WebGL2RenderingContext): WebGLVertexArrayObject {
    const vao = gl.createVertexArray();
    if (!vao) throw new Error("gl.createVertexArray failed");
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    if (!buf) throw new Error("gl.createBuffer failed");
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, FULLSCREEN_QUAD, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return vao;
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const EQ_TO_CUBE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMap;   // equirectangular HDR, a 2D texture
uniform mat4 uView;
uniform mat4 uProj;
out vec4 outColor;
const float PI = 3.14159265359;
void main() {
  // Reconstruct the world-space view direction from the interpolated UV (resolution
  // independent: gl_FragCoord divided by a hardcoded size is wrong for any other size).
  vec2 ndcXY = vUv * 2.0 - 1.0;
  vec4 p = inverse(uProj) * vec4(ndcXY, -1.0, 1.0);
  vec3 viewDir = normalize(p.xyz / p.w);
  vec3 dir = normalize((inverse(uView) * vec4(viewDir, 0.0)).xyz);
  vec2 uv;
  uv.y = acos(clamp(dir.y, -1.0, 1.0)) / PI;
  uv.x = atan(dir.z, dir.x) / (2.0 * PI) + 0.5;
  vec3 color = texture(uMap, uv).rgb;
  outColor = vec4(color, 1.0);
}`;

const IRRADIANCE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform samplerCube uMap;   // radiance cubemap: samplerCube takes a vec3 direction directly
uniform mat4 uView;
uniform mat4 uProj;
out vec4 outColor;
const float PI = 3.14159265359;
vec3 rayDir(vec2 uv, mat4 view, mat4 proj) {
  vec2 ndcXY = uv * 2.0 - 1.0;
  vec4 p = inverse(proj) * vec4(ndcXY, -1.0, 1.0);
  vec3 viewDir = normalize(p.xyz / p.w);
  return normalize((inverse(view) * vec4(viewDir, 0.0)).xyz);
}
void main() {
  vec3 N = rayDir(vUv, uView, uProj);
  vec3 irradiance = vec3(0.0);
  // Uniform hemisphere sampling (pdf = 1/2pi): E = (2pi/N) * sum L(w) * cos(theta).
  vec3 up = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(up, N));
  vec3 bitangent = cross(N, tangent);
  for (int i = 0; i < 1024; i++) {
    float r1 = (float(i) + 0.5) / 1024.0;
    float r2 = (float((i * 37) % 1024) + 0.5) / 1024.0;
    float z = r1;                                  // hemisphere: cos(theta) in [0,1)
    float r = sqrt(max(0.0, 1.0 - z * z));
    float ang = 6.28318530718 * r2;
    vec3 sampleDir = normalize(tangent * r * cos(ang) + bitangent * r * sin(ang) + N * z);
    irradiance += texture(uMap, sampleDir).rgb * z; // z = cos(theta) = dot(sampleDir, N)
  }
  irradiance *= 2.0 * PI / 1024.0;
  outColor = vec4(irradiance, 1.0);
}`;

const PREFILTER_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform samplerCube uMap;   // radiance cubemap: samplerCube takes a vec3 direction directly
uniform mat4 uView;
uniform mat4 uProj;
uniform float uRoughness;
out vec4 outColor;
const float PI = 3.14159265359;
vec3 rayDir(vec2 uv, mat4 view, mat4 proj) {
  vec2 ndcXY = uv * 2.0 - 1.0;
  vec4 p = inverse(proj) * vec4(ndcXY, -1.0, 1.0);
  vec3 viewDir = normalize(p.xyz / p.w);
  return normalize((inverse(view) * vec4(viewDir, 0.0)).xyz);
}
vec3 importanceSampleGGX(vec2 Xi, vec3 N, float roughness) {
  float a = roughness * roughness;
  float phi = 6.28318530718 * Xi.x;
  float cosTheta = sqrt((1.0 - Xi.y) / (1.0 + (a*a - 1.0) * Xi.y));
  float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  vec3 H_local = sinTheta * vec3(cos(phi), sin(phi), 0.0) + cosTheta * vec3(0.0, 0.0, 1.0);
  
  // Build tangent space basis from N
  vec3 up = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(up, N));
  vec3 bitangent = cross(N, tangent);
  vec3 H = normalize(tangent * H_local.x + bitangent * H_local.y + N * H_local.z);
  return H;
}
void main() {
  vec3 N = rayDir(vUv, uView, uProj);
  vec3 V = N;   // reflection lookup for an environment map: view direction equals the normal
  vec3 filteredColor = vec3(0.0);
  float totalWeight = 0.0;
  const int SAMPLES = 1024;
  // Importance-sampled GGX: the NDF cancels against the sampling pdf, so the weighted
  // average is simply sum L(w_i) * NdotL_i over the samples.
  for (int i = 0; i < SAMPLES; i++) {
    float r1 = (float(i) + 0.5) / float(SAMPLES);
    float r2 = (float((i * 53) % SAMPLES) + 0.5) / float(SAMPLES);
    vec3 H = importanceSampleGGX(vec2(r1, r2), N, uRoughness);
    vec3 L = normalize(2.0 * dot(V, H) * H - V);
    float NdotL = max(dot(N, L), 0.0);
    if (NdotL > 0.0) {
      filteredColor += texture(uMap, L).rgb * NdotL;
      totalWeight += NdotL;
    }
  }
  filteredColor = totalWeight > 0.0 ? filteredColor / totalWeight : vec3(0.0);
  outColor = vec4(filteredColor, 1.0);
}`;

const BRDF_LUT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
const float PI = 3.14159265359;
void main() {
  float roughness = vUv.x;
  float nv = vUv.y;
  vec3 V;
  V.x = sqrt(1.0 - nv * nv);
  V.y = 0.0;
  V.z = nv;
  const int SAMPLES = 1024;
  float var = roughness * roughness;
  float num = 0.0, denom = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float r1 = float(i) / float(SAMPLES);
    float r2 = float(i * 71) / float(SAMPLES);
    float a = var;
    float phi = 6.28318530718 * r1;
    float cosTheta = sqrt((1.0 - r2) / (1.0 + (a*a - 1.0) * r2));
    float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
    vec3 H = vec3(sinTheta * cos(phi), sinTheta * sin(phi), cosTheta);
    H = normalize(H);
    vec3 L = normalize(2.0 * dot(V, H) * H - V);
    float NdotL = max(L.z, 0.0);
    float NdotH = max(H.z, 0.0);
    float VdotH = max(dot(V, H), 0.0);
    if (NdotL > 0.0) {
      float D = a * a / (PI * pow(NdotH * NdotH * (a*a - 1.0) + 1.0, 2.0) + 1e-5);
      float G = (VdotH > 0.0001) ? (2.0 * NdotH * NdotL / VdotH) : 0.0;
      float Gs = G * D / (4.0 * NdotH * NdotH + 1e-5);
      if (VdotH > 0.0) {
        num += Gs * NdotL;
        denom += NdotL;
      }
    }
  }
  outColor = vec4(denom > 0.0 ? vec2(num / denom, nv) : vec2(0.0), 0.0, 1.0);
}`;

// ---------------------------------------------------------------------------
// EnvironmentMap: the complete IBL asset
// ---------------------------------------------------------------------------

export interface EnvironmentMapOptions {
    size?: number;
    irradianceSize?: number;
    prefilterSize?: number;
    brdfSize?: number;
    maxMips?: number;
}

export class EnvironmentMap {
    readonly gl: WebGL2RenderingContext;
    readonly radiance: WebGLTexture;       // TEXTURE_CUBE_MAP, mipmapped
    readonly irradiance: WebGLTexture;     // TEXTURE_CUBE_MAP (small)
    readonly prefiltered: WebGLTexture;    // TEXTURE_CUBE_MAP, mipmapped per roughness
    readonly brdfLut: WebGLTexture;        // TEXTURE_2D
    intensity = 1.0;
    rotation: [number, number, number] = [0, 0, 0]; // yaw, pitch, roll (radians)
    enabled = true;

    constructor(gl: WebGL2RenderingContext, radiance: WebGLTexture, irradiance: WebGLTexture,
                prefiltered: WebGLTexture, brdfLut: WebGLTexture) {
        this.gl = gl;
        this.radiance = radiance;
        this.irradiance = irradiance;
        this.prefiltered = prefiltered;
        this.brdfLut = brdfLut;
    }

    bind(unit = 5): void {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.radiance);
        gl.activeTexture(gl.TEXTURE0 + unit + 1);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.irradiance);
        gl.activeTexture(gl.TEXTURE0 + unit + 2);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.prefiltered);
        gl.activeTexture(gl.TEXTURE0 + unit + 3);
        gl.bindTexture(gl.TEXTURE_2D, this.brdfLut);
    }

    dispose(): void {
        const gl = this.gl;
        // Unbind textures from all texture units before deleting to avoid INVALID_OPERATION
        gl.activeTexture(gl.TEXTURE5);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        gl.activeTexture(gl.TEXTURE6);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        gl.activeTexture(gl.TEXTURE8);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.deleteTexture(this.radiance);
        gl.deleteTexture(this.irradiance);
        gl.deleteTexture(this.prefiltered);
        gl.deleteTexture(this.brdfLut);
    }
}

/** Create an EnvironmentMap from HDR float data. Returns null if float textures unsupported. */
export async function createEnvironmentMap(gl: WebGL2RenderingContext, hdrData: HdrImage,
                                           options: EnvironmentMapOptions = {}): Promise<EnvironmentMap | null> {
    const { width, height, data } = hdrData;
    const size = options.size ?? 256;
    const irradianceSize = options.irradianceSize ?? 32;
    const prefilterSize = options.prefilterSize ?? 128;
    const brdfSize = options.brdfSize ?? 512;

    const extFloat = gl.getExtension("EXT_color_buffer_float");
    const canFloat = !!extFloat;
    if (!canFloat) return null;

    const texInternal = gl.RGBA16F;
    const texType = gl.HALF_FLOAT;

    // Resource tracking for exception-safe cleanup
    const resources = {
        textures: [] as WebGLTexture[],
        programs: [] as WebGLProgram[],
        framebuffers: [] as WebGLFramebuffer[],
        vao: null as WebGLVertexArrayObject | null,
    };
    const trackTexture = (t: WebGLTexture) => { if (t) resources.textures.push(t); return t; };
    const trackProgram = (p: WebGLProgram) => { if (p) resources.programs.push(p); return p; };
    const trackVAO = (v: WebGLVertexArrayObject) => { if (v) resources.vao = v; return v; };
    const cleanup = () => {
        resources.framebuffers.forEach(f => gl.deleteFramebuffer(f));
        resources.textures.forEach(t => gl.deleteTexture(t));
        resources.programs.forEach(p => gl.deleteProgram(p));
        if (resources.vao) gl.deleteVertexArray(resources.vao);
    };

    try {
    // texImage2D with internalformat RGBA16F requires a Uint16Array of half-floats in RGBA
    // order (4 channels per pixel). The parser produces interleaved Float32 RGB, so convert
    // explicitly: passing Float32Array with HALF_FLOAT is a GL type mismatch (GL_INVALID_OPERATION).
    // Source `data` is RGB-interleaved (3 floats per pixel); the target is RGBA (4 half-floats per
    // pixel). The source cursor therefore advances by 3 while the target cursor advances by 4.
    const equiRGBA = new Uint16Array(width * height * 4);
    for (let px = 0; px < width * height; px++) {
        const j = px * 4;
        const i = px * 3;
        equiRGBA[j] = floatToHalf(data[i]);
        equiRGBA[j + 1] = floatToHalf(data[i + 1]);
        equiRGBA[j + 2] = floatToHalf(data[i + 2]);
        equiRGBA[j + 3] = floatToHalf(1);
    }
    const equiTex = gl.createTexture();
    if (!equiTex) throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, equiTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, texInternal, width, height, 0, gl.RGBA, texType, equiRGBA);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const vao = trackVAO(createFullscreenVAO(gl));

    function makeCubeFbo(w: number, h: number, mipmapped: boolean): { tex: WebGLTexture } {
        const tex = trackTexture(gl.createTexture());
        if (!tex) throw new Error("gl.createTexture failed");
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
        const levels = mipmapped ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
        for (let f = 0; f < 6; f++) {
            for (let l = 0; l < levels; l++) {
                const fw = Math.max(1, w >> l);
                const fh = Math.max(1, h >> l);
                gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, l, texInternal, fw, fh, 0, gl.RGBA, texType, null);
            }
        }
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return { tex };
    }

    function makeTex2D(w: number, h: number): WebGLTexture {
        const tex = trackTexture(gl.createTexture());
        if (!tex) throw new Error("gl.createTexture failed");
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, texInternal, w, h, 0, gl.RGBA, texType, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return tex;
    }

    function renderCubeFace(program: WebGLProgram, locs: Record<string, WebGLUniformLocation | null>,
                            targetTex: WebGLTexture, size: number, faceIndex: number,
                            mipLevel: number, setup: () => void): void {
        const fbo = gl.createFramebuffer();
        if (!fbo) throw new Error("gl.createFramebuffer failed");
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        const fw = Math.max(1, size >> mipLevel);
        const fh = Math.max(1, size >> mipLevel);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + faceIndex, targetTex, mipLevel);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(fbo);
            throw new Error(`renderCubeFace: framebuffer incomplete (0x${status.toString(16)}) face=${faceIndex} mip=${mipLevel} size=${fw}`);
        }
        gl.viewport(0, 0, fw, fh);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        setup();
        gl.bindVertexArray(vao);
        // The shared VAO buffer is a four-vertex strip-order quad (FULLSCREEN_QUAD). Drawing it as
        // TRIANGLES with only 3 vertices covers just the bottom-left triangle, leaving the top-right
        // half of every cube face at the clear colour. TRIANGLE_STRIP over all 4 vertices covers the
        // whole face, matching renderTo2D. (Topology verified: the buffer is a quad, not an oversized
        // fullscreen triangle, so the 3-vertex draw could not have been intentional here.)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fbo);
    }

    function renderTo2D(program: WebGLProgram, locs: Record<string, WebGLUniformLocation | null>,
                        targetTex: WebGLTexture, w: number, h: number,
                        setup: () => void): void {
        const fbo = gl.createFramebuffer();
        if (!fbo) throw new Error("gl.createFramebuffer failed");
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, targetTex, 0);
        gl.viewport(0, 0, w, h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        setup();
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fbo);
    }

    const cubeProj = perspective(Math.PI / 2, 1, 0.1, 10.0);

    // Compile shaders.
    const eqProg = trackProgram(createProgram(gl, FULLSCREEN_VS, EQ_TO_CUBE_FS));
    const irrProg = trackProgram(createProgram(gl, FULLSCREEN_VS, IRRADIANCE_FS));
    const preProg = trackProgram(createProgram(gl, FULLSCREEN_VS, PREFILTER_FS));
    const brdfProg = trackProgram(createProgram(gl, FULLSCREEN_VS, BRDF_LUT_FS));

    const eqLoc = {
        uMap: gl.getUniformLocation(eqProg, "uMap"),
        uView: gl.getUniformLocation(eqProg, "uView"),
        uProj: gl.getUniformLocation(eqProg, "uProj"),
    };
    const irrLoc = {
        uMap: gl.getUniformLocation(irrProg, "uMap"),
        uView: gl.getUniformLocation(irrProg, "uView"),
        uProj: gl.getUniformLocation(irrProg, "uProj"),
    };
    const preLoc = {
        uMap: gl.getUniformLocation(preProg, "uMap"),
        uView: gl.getUniformLocation(preProg, "uView"),
        uProj: gl.getUniformLocation(preProg, "uProj"),
        uRoughness: gl.getUniformLocation(preProg, "uRoughness"),
    };

    // 2. Equirectangular -> cubemap (radiance).
    const radianceResult = makeCubeFbo(size, size, true);
    const radianceTex = radianceResult.tex;
    // Source the equirectangular texture on unit 0 and keep the render target (radianceTex) OFF the
    // sampled unit. makeCubeFbo leaves radianceTex bound to whatever unit was active; if that is unit
    // 0 the driver sees the colour attachment bound to a unit the program samples and rejects the draw
    // with INVALID_OPERATION (a framebuffer feedback loop), even though the shader only reads the 2D
    // binding. Clearing unit 0's cube binding avoids that regardless of which unit makeCubeFbo used.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, equiTex);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    // Uniforms are set inside the per-face setup callback, which runs after renderCubeFace binds the
    // program. Setting them here (before any useProgram) would raise INVALID_OPERATION because no
    // program object is current at that point.
    for (let f = 0; f < 6; f++) {
        const faceView = lookAt([0, 0, 0], CUBE_FACES[f].target, CUBE_FACES[f].up);
        for (let m = 0; m < Math.floor(Math.log2(size)) + 1; m++) {
            renderCubeFace(eqProg, eqLoc, radianceTex, size, f, m, () => {
                gl.uniform1i(eqLoc.uMap, 0);
                gl.uniformMatrix4fv(eqLoc.uProj, false, cubeProj);
                gl.uniformMatrix4fv(eqLoc.uView, false, faceView);
            });
        }
    }
    // Every mip level was rendered explicitly above; no generateMipmap needed (and calling
    // it here would operate on whatever cubemap is bound, not necessarily this one).

    // 3. Irradiance cubemap.
    const irradianceResult = makeCubeFbo(irradianceSize, irradianceSize, false);
    const irradianceTex = irradianceResult.tex;
    // Source the radiance cubemap on unit 0 (the unit the shader samples). Binding it after selecting
    // unit 0 also evicts irradianceTex from unit 0, so the render target is never on the sampled unit.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, radianceTex);
    for (let f = 0; f < 6; f++) {
        const faceView = lookAt([0, 0, 0], CUBE_FACES[f].target, CUBE_FACES[f].up);
        renderCubeFace(irrProg, irrLoc, irradianceTex, irradianceSize, f, 0, () => {
            gl.uniform1i(irrLoc.uMap, 0);
            gl.uniformMatrix4fv(irrLoc.uProj, false, cubeProj);
            gl.uniformMatrix4fv(irrLoc.uView, false, faceView);
        });
    }

    // 4. Prefiltered specular cubemap.
    const prefilteredResult = makeCubeFbo(prefilterSize, prefilterSize, true);
    const prefilteredTex = prefilteredResult.tex;
    // Source the radiance cubemap on unit 0; binding it after selecting unit 0 evicts prefilteredTex
    // from unit 0 so the render target is never on the sampled unit (no framebuffer feedback loop).
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, radianceTex);
    const maxMip = Math.floor(Math.log2(prefilterSize)) + 1;
    for (let m = 0; m < maxMip; m++) {
        const roughness = m / Math.max(1, maxMip - 1);
        for (let f = 0; f < 6; f++) {
            const faceView = lookAt([0, 0, 0], CUBE_FACES[f].target, CUBE_FACES[f].up);
            renderCubeFace(preProg, preLoc, prefilteredTex, prefilterSize, f, m, () => {
                gl.uniform1i(preLoc.uMap, 0);
                gl.uniformMatrix4fv(preLoc.uProj, false, cubeProj);
                gl.uniformMatrix4fv(preLoc.uView, false, faceView);
                gl.uniform1f(preLoc.uRoughness, roughness);
            });
        }
    }
    // Each mip level holds a specific roughness (m / (maxMip-1)); a generateMipmap here would
    // destroy that mapping (and would act on the radiance cubemap still bound to the texture
    // unit, not this one). The explicit per-level renders above are the complete chain.

    // 5. BRDF integration LUT.
    const brdfTex = makeTex2D(brdfSize, brdfSize);
    renderTo2D(brdfProg, {}, brdfTex, brdfSize, brdfSize, () => { });

    return new EnvironmentMap(gl, radianceTex, irradianceTex, prefilteredTex, brdfTex);
} finally {
    cleanup();
}
}

/** Create a trivial environment map from a single colour when no HDR is available. */
export function createDefaultEnvironment(gl: WebGL2RenderingContext): EnvironmentMap {
    const gray = new Uint8Array([128, 128, 128, 255]);
    const cube = gl.createTexture();
    if (!cube) throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
    for (let f = 0; f < 6; f++) {
        gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, gray);
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const brdfTex = solidTexture(gl, [0, 0, 0, 255]);
    return new EnvironmentMap(gl, cube, cube, cube, brdfTex);
}
