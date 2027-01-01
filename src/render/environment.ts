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

import { createProgram, loadTexture, solidTexture } from "./gl.js";
import { perspective, lookAt, normalize } from "./math.js";

// ---------------------------------------------------------------------------
// HDR (RGBE) parser
// ---------------------------------------------------------------------------

export interface HdrImage {
    width: number;
    height: number;
    data: Float32Array; // r,g,b per pixel, linear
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

function parseHdr(data: Uint8Array): HdrImage {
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
        const scanline: number[] = [];
        const scanlineByteCount = width * 3;
        if (data[ptr] === 0x02 && data[ptr + 1] === 0x02 &&
            data[ptr + 2] > 0x20 && data[ptr + 2] < 0x90 &&
            (data[ptr + 3] & 0x80)) {
            const runLen = ((data[ptr + 2] << 8) | data[ptr + 3]);
            if (runLen !== width) {
                ptr = offset;
            } else {
                ptr += 4;
                for (let comp = 0; comp < 4; comp++) {
                    let i = 0;
                    while (i < width) {
                        const code = data[ptr++];
                        const val = data[ptr++];
                        const count = (code > 128) ? code - 128 : 1;
                        if (code > 128) {
                            for (let c = 0; c < count; c++) scanline.push(val);
                        } else {
                            for (let c = 0; c < count; c++) scanline.push(data[ptr++]);
                        }
                        i += count;
                    }
                }
            }
        }
        if (scanline.length === 0) {
            ptr = offset;
            for (let i = 0; i < width * 4; i++) scanline.push(data[ptr++]);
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
in vec4 aPosition;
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
uniform sampler2D uMap;
uniform mat4 uView;
uniform mat4 uProj;
out vec4 outColor;
void main() {
  vec4 ndc = vec4(gl_FragCoord.xy / vec2(1024.0) * 2.0 - 1.0, 0.0, 1.0);
  vec4 viewPos = inverse(uProj) * ndc;
  viewPos.z = -1.0;
  vec3 world = (inverse(uView) * viewPos).xyz;
  vec3 dir = normalize(world);
  vec2 uv;
  uv.y = acos(clamp(dir.y, -1.0, 1.0)) / 3.14159265359;
  uv.x = atan(dir.z, dir.x) / 6.28318530718 + 0.5;
  vec3 color = texture(uMap, uv).rgb;
  outColor = vec4(color, 1.0);
}`;

const IRRADIANCE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMap;
uniform mat4 uView;
uniform mat4 uProj;
out vec4 outColor;
const float PI = 3.14159265359;
void main() {
  vec4 ndc = vec4(gl_FragCoord.xy / vec2(32.0) * 2.0 - 1.0, 0.0, 1.0);
  vec4 viewPos = inverse(uProj) * ndc;
  viewPos.z = -1.0;
  vec3 world = (inverse(uView) * viewPos).xyz;
  vec3 N = normalize(world);
  vec3 irradiance = vec3(0.0);
  for (int i = 0; i < 1024; i++) {
    float r1 = float(i) / 1024.0;
    float r2 = float(i * 37) / 1024.0;
    float z = 1.0 - 2.0 * r1;
    float r = sqrt(max(0.0, 1.0 - z * z));
    float ang = 6.28318530718 * r2;
    vec3 tangent = normalize(cross(N, vec3(0.0, 1.0, 0.0)));
    if (length(tangent) < 0.001) tangent = normalize(cross(N, vec3(1.0, 0.0, 0.0)));
    vec3 bitangent = cross(N, tangent);
    vec3 sampleDir = tangent * r * cos(ang) + bitangent * r * sin(ang) + N * z;
    if (dot(sampleDir, N) < 0.0) continue;
    vec3 absN = abs(sampleDir);
    vec3 faceUV;
    float scale;
    if (absN.x >= absN.y && absN.x >= absN.z) {
      faceUV = vec3(-sampleDir.z, sampleDir.y, sampleDir.x);
      scale = 1.0 / absN.x;
    } else if (absN.y >= absN.x && absN.y >= absN.z) {
      faceUV = vec3(sampleDir.x, -sampleDir.z, sampleDir.y);
      scale = 1.0 / absN.y;
    } else {
      faceUV = vec3(sampleDir.x, sampleDir.y, -sampleDir.z);
      scale = 1.0 / absN.z;
    }
    vec2 uv;
    if (absN.x >= absN.y && absN.x >= absN.z) {
      uv = vec2(faceUV.z, faceUV.y);
      if (sampleDir.x > 0) uv.x = 1.0 - uv.x;
    } else if (absN.y >= absN.x && absN.y >= absN.z) {
      uv = vec2(faceUV.x, faceUV.z);
      if (sampleDir.y > 0) uv.y = 1.0 - uv.y;
    } else {
      uv = vec2(faceUV.x, faceUV.y);
      if (sampleDir.z > 0) uv.x = 1.0 - uv.x;
    }
    vec3 radiance = texture(uMap, uv).rgb;
    irradiance += radiance * dot(sampleDir, N);
  }
  irradiance *= PI / 1024.0;
  outColor = vec4(irradiance, 1.0);
}`;

const PREFILTER_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMap;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uRoughness;
out vec4 outColor;
const float PI = 3.14159265359;
vec3 importanceSampleGGX(vec2 Xi, vec3 N, float roughness) {
  float a = roughness * roughness;
  float phi = 6.28318530718 * Xi.x;
  float cosTheta = sqrt((1.0 - Xi.y) / (1.0 + (a*a - 1.0) * Xi.y));
  float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  vec3 H = sinTheta * vec3(cos(phi), sin(phi), 0.0) + cosTheta * N;
  return normalize(H);
}
void main() {
  vec4 ndc = vec4(gl_FragCoord.xy / vec2(128.0) * 2.0 - 1.0, 0.0, 1.0);
  vec4 viewPos = inverse(uProj) * ndc;
  viewPos.z = -1.0;
  vec3 world = (inverse(uView) * viewPos).xyz;
  vec3 N = normalize(world);
  vec3 R = N;
  vec3 V = R;
  vec3 filteredColor = vec3(0.0);
  const int SAMPLES = 1024;
  for (int i = 0; i < SAMPLES; i++) {
    float r1 = float(i) / float(SAMPLES);
    float r2 = float(i * 53) / float(SAMPLES);
    vec3 H = importanceSampleGGX(vec2(r1, r2), N, uRoughness);
    vec3 L = normalize(2.0 * dot(V, H) * H - V);
    float NdotL = max(dot(N, L), 0.0);
    if (NdotL > 0.0) {
      vec3 absL = abs(L);
      vec3 faceUV;
      float scale;
      if (absL.x >= absL.y && absL.x >= absL.z) {
        faceUV = vec3(-L.z, L.y, L.x);
        scale = 1.0 / absL.x;
      } else if (absL.y >= absL.x && absL.y >= absL.z) {
        faceUV = vec3(L.x, -L.z, L.y);
        scale = 1.0 / absL.y;
      } else {
        faceUV = vec3(L.x, L.y, -L.z);
        scale = 1.0 / absL.z;
      }
      vec2 uv;
      if (absL.x >= absL.y && absL.x >= absL.z) {
        uv = vec2(faceUV.z, faceUV.y);
        if (L.x > 0) uv.x = 1.0 - uv.x;
      } else if (absL.y >= absL.x && absL.y >= absL.z) {
        uv = vec2(faceUV.x, faceUV.z);
        if (L.y > 0) uv.y = 1.0 - uv.y;
      } else {
        uv = vec2(faceUV.x, faceUV.y);
        if (L.z > 0) uv.x = 1.0 - uv.x;
      }
      vec3 radiance = texture(uMap, uv).rgb;
      float D = 1.0 / (PI * pow(max(0.0, dot(N,H)), 4.0) * pow(uRoughness, 4.0) + 1e-5);
      filteredColor += radiance * NdotL * D;
    }
  }
  filteredColor *= PI / float(SAMPLES);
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

    // 1. Upload equirectangular HDR as a 2D texture.
    const equiTex = gl.createTexture();
    if (!equiTex) throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, equiTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, texInternal, width, height, 0, gl.RGBA, texType, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const vao = createFullscreenVAO(gl);

    function makeCubeFbo(w: number, h: number, mipmapped: boolean): { tex: WebGLTexture } {
        const tex = gl.createTexture();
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
        const tex = gl.createTexture();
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
        gl.viewport(0, 0, fw, fh);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        setup();
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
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
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(fbo);
    }

    const cubeProj = perspective(Math.PI / 2, 1, 0.1, 10.0);

    // Compile shaders.
    const eqProg = createProgram(gl, FULLSCREEN_VS, EQ_TO_CUBE_FS);
    const irrProg = createProgram(gl, FULLSCREEN_VS, IRRADIANCE_FS);
    const preProg = createProgram(gl, FULLSCREEN_VS, PREFILTER_FS);
    const brdfProg = createProgram(gl, FULLSCREEN_VS, BRDF_LUT_FS);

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
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, radianceTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, equiTex);
    gl.uniform1i(eqLoc.uMap, 0);
    gl.uniformMatrix4fv(eqLoc.uProj, false, cubeProj);
    for (let f = 0; f < 6; f++) {
        const faceView = lookAt([0, 0, 0], CUBE_FACES[f].target, CUBE_FACES[f].up);
        for (let m = 0; m < Math.floor(Math.log2(size)) + 1; m++) {
            const ms = Math.max(1, size >> m);
            renderCubeFace(eqProg, eqLoc, radianceTex, size, f, m, () => {
                gl.uniform1i(eqLoc.uMap, 0);
                gl.uniformMatrix4fv(eqLoc.uView, false, faceView);
            });
        }
    }
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);

    // 3. Irradiance cubemap.
    const irradianceResult = makeCubeFbo(irradianceSize, irradianceSize, false);
    const irradianceTex = irradianceResult.tex;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, radianceTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(irrLoc.uMap, 0);
    gl.uniformMatrix4fv(irrLoc.uProj, false, cubeProj);
    for (let f = 0; f < 6; f++) {
        const faceView = lookAt([0, 0, 0], CUBE_FACES[f].target, CUBE_FACES[f].up);
        renderCubeFace(irrProg, irrLoc, irradianceTex, irradianceSize, f, 0, () => {
            gl.uniform1i(irrLoc.uMap, 0);
            gl.uniformMatrix4fv(irrLoc.uView, false, faceView);
        });
    }

    // 4. Prefiltered specular cubemap.
    const prefilteredResult = makeCubeFbo(prefilterSize, prefilterSize, true);
    const prefilteredTex = prefilteredResult.tex;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, radianceTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(preLoc.uMap, 0);
    gl.uniformMatrix4fv(preLoc.uProj, false, cubeProj);
    const maxMip = Math.floor(Math.log2(prefilterSize)) + 1;
    for (let m = 0; m < maxMip; m++) {
        const roughness = m / Math.max(1, maxMip - 1);
        const ms = Math.max(1, prefilterSize >> m);
        for (let f = 0; f < 6; f++) {
            const faceView = lookAt([0, 0, 0], CUBE_FACES[f].target, CUBE_FACES[f].up);
            renderCubeFace(preProg, preLoc, prefilteredTex, prefilterSize, f, m, () => {
                gl.uniform1i(preLoc.uMap, 0);
                gl.uniformMatrix4fv(preLoc.uView, false, faceView);
                gl.uniform1f(preLoc.uRoughness, roughness);
            });
        }
    }
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);

    // 5. BRDF integration LUT.
    const brdfTex = makeTex2D(brdfSize, brdfSize);
    renderTo2D(brdfProg, {}, brdfTex, brdfSize, brdfSize, () => { });

    // Cleanup.
    gl.deleteTexture(equiTex);
    gl.deleteProgram(eqProg);
    gl.deleteProgram(irrProg);
    gl.deleteProgram(preProg);
    gl.deleteProgram(brdfProg);
    gl.deleteVertexArray(vao);

    return new EnvironmentMap(gl, radianceTex, irradianceTex, prefilteredTex, brdfTex);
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
