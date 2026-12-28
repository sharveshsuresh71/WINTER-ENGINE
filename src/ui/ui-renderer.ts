// WebGL2 renderer for the UI draw list (ui.ts buildDrawList). Items are batched by texture: each run of
// items that share a texture is one draw call. Rectangles use a 1x1 white texture, so one shader draws
// both rectangles and glyph or image quads. Alpha blending is straight (SRC_ALPHA, ONE_MINUS_SRC_ALPHA).
import type { DrawItem } from "./ui.js";

const VS = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
in vec4 a_color;
uniform vec2 u_viewport;
out vec2 v_uv;
out vec4 v_color;
void main() {
  // Pixel space with y down (the top-left corner of the canvas is (0,0)) to clip space.
  vec2 clip = vec2(a_pos.x / u_viewport.x * 2.0 - 1.0, 1.0 - a_pos.y / u_viewport.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
in vec4 v_color;
uniform sampler2D u_tex;
out vec4 o_color;
void main() {
  o_color = texture(u_tex, v_uv) * v_color;
}`;

export const WHITE_KEY = "__white";
const FLOATS_PER_VERTEX = 8;

export interface UiDrawResult {
  /** Items drawn. */
  drawn: number;
  /** Items skipped because their texture was not uploaded, with the texture key. */
  skipped: string[];
}

export class UiRenderer {
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private textures = new Map<string, WebGLTexture>();
  private uViewport: WebGLUniformLocation;
  private uTex: WebGLUniformLocation;
  private capacity = 0;
  private disposed = false;

  constructor(private gl: WebGL2RenderingContext) {
    const compile = (type: number, src: string): WebGLShader => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) ?? "";
        gl.deleteShader(sh);
        throw new Error(`UI shader failed to compile: ${log}`);
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VS);
    const fs = compile(gl.FRAGMENT_SHADER, FS);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? "";
      gl.deleteProgram(program);
      throw new Error(`UI program failed to link: ${log}`);
    }
    this.program = program;
    this.uViewport = gl.getUniformLocation(program, "u_viewport")!;
    this.uTex = gl.getUniformLocation(program, "u_tex")!;

    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const stride = FLOATS_PER_VERTEX * 4;
    const a = (name: string, size: number, offset: number) => {
      const loc = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
    };
    a("a_pos", 2, 0);
    a("a_uv", 2, 2 * 4);
    a("a_color", 4, 4 * 4);
    gl.bindVertexArray(null);

    // The white texture is what rectangles sample.
    this.setTexture(WHITE_KEY, new Uint8Array([255, 255, 255, 255]), 1, 1);
  }

  /** Uploads a texture under a key. Bytes are RGBA8; images are anything texImage2D accepts. */
  setTexture(key: string, source: Uint8Array | TexImageSource, width?: number, height?: number): void {
    this.assertLive();
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (source instanceof Uint8Array) {
      if (width === undefined || height === undefined || source.length !== width * height * 4) {
        gl.deleteTexture(tex);
        throw new Error(`texture "${key}" needs ${width}x${height}x4 bytes`);
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.releaseTexture(key);
    this.textures.set(key, tex);
  }

  hasTexture(key: string): boolean { return this.textures.has(key); }
  textureCount(): number { return this.textures.size; }

  private releaseTexture(key: string): void {
    const old = this.textures.get(key);
    if (old) this.gl.deleteTexture(old);
    this.textures.delete(key);
  }

  /** Draws the items in order over the current framebuffer. The viewport is in CSS pixels. */
  draw(items: DrawItem[], viewport: { w: number; h: number }): UiDrawResult {
    this.assertLive();
    const gl = this.gl;
    const skipped: string[] = [];
    // Build vertices, one run per texture, skipping runs whose texture is missing.
    type Run = { texture: string; start: number; count: number };
    const runs: Run[] = [];
    const verts: number[] = [];
    let drawn = 0;
    const pushQuad = (x: number, y: number, w: number, h: number, u0: number, v0: number, u1: number, v1: number, c: number[]) => {
      const corners: [number, number, number, number][] = [
        [x, y, u0, v0], [x + w, y, u1, v0], [x, y + h, u0, v1],
        [x + w, y, u1, v0], [x + w, y + h, u1, v1], [x, y + h, u0, v1],
      ];
      for (const [px, py, u, v] of corners) verts.push(px, py, u, v, c[0], c[1], c[2], c[3]);
    };
    for (const item of items) {
      const texture = item.kind === "rect" ? WHITE_KEY : item.texture;
      if (!this.textures.has(texture)) {
        skipped.push(texture);
        continue;
      }
      const last = runs[runs.length - 1];
      const vertexStart = verts.length / FLOATS_PER_VERTEX;
      if (item.kind === "rect") pushQuad(item.x, item.y, item.w, item.h, 0, 0, 1, 1, item.color);
      else pushQuad(item.x, item.y, item.w, item.h, item.u0, item.v0, item.u1, item.v1, item.color);
      if (last && last.texture === texture) last.count += 6;
      else runs.push({ texture, start: vertexStart, count: 6 });
      drawn++;
    }
    if (verts.length === 0) return { drawn, skipped };

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.program);
    gl.uniform2f(this.uViewport, viewport.w, viewport.h);
    gl.uniform1i(this.uTex, 0);
    gl.activeTexture(gl.TEXTURE0);

    const data = new Float32Array(verts);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    if (data.byteLength > this.capacity) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      this.capacity = data.byteLength;
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    }
    for (const run of runs) {
      gl.bindTexture(gl.TEXTURE_2D, this.textures.get(run.texture)!);
      gl.drawArrays(gl.TRIANGLES, run.start, run.count);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    return { drawn, skipped };
  }

  private assertLive(): void {
    if (this.disposed) throw new Error("UI renderer is disposed");
  }

  /** Frees the program, buffers and textures. The renderer cannot be used afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    for (const tex of this.textures.values()) gl.deleteTexture(tex);
    this.textures.clear();
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
