// WebGL 2 forward renderer: depth-tested meshes, one directional light, optional texture,
// frustum culling per mesh. Model matrices must be rigid or uniformly scaled so the
// model matrix can be used for normals.
import { Mat4, Vec3, normalize } from "./math.js";
import { PerspectiveCamera, aabbInFrustum } from "./camera.js";
import { Mesh, createProgram } from "./gl.js";
import type { DirectionalShadowMap } from "./shadow.js";

export interface Material {
  color: [number, number, number];
  texture?: WebGLTexture | null;
  normalTexture?: WebGLTexture | null;
  metallicRoughnessTexture?: WebGLTexture | null;
  emissiveTexture?: WebGLTexture | null;
  metallic?: number;
  roughness?: number;
  emissive?: [number, number, number];
  /** Column-major joint matrices, up to 64 joints. */
  boneMatrices?: Float32Array;
}

export interface DirectionalLight {
  direction: Vec3; // direction the light travels (from the light toward the scene)
  color: [number, number, number];
  ambient: [number, number, number];
}

export interface FrameStats {
  drawn: number;
  culled: number;
}

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aTangent;
layout(location = 4) in uvec4 aJoints;
layout(location = 5) in vec4 aWeights;
uniform bool uUseSkin; uniform mat4 uBones[48];
uniform mat4 uModel;
uniform mat4 uViewProjection;
out vec3 vNormal;
out vec2 vUv;
out vec3 vTangent;
out float vHandedness;
out vec3 vWorldPosition;
out vec4 vShadowCoord;
uniform mat4 uLightViewProjection;
void main() {
  mat4 skin = mat4(1.0);
  if (uUseSkin) { skin = mat4(0.0); float totalWeight=0.0; for (int i=0;i<4;i++) { uint j=min(aJoints[i],47u); skin += uBones[int(j)] * aWeights[i]; totalWeight += aWeights[i]; } skin = totalWeight>0.0001 ? skin/totalWeight : mat4(1.0); }
  vec4 localPosition = uUseSkin ? skin * vec4(aPosition,1.0) : vec4(aPosition,1.0);
  vec3 localNormal = uUseSkin ? mat3(skin) * aNormal : aNormal;
  vNormal = mat3(uModel) * localNormal;
  vUv = aUv;
  vTangent = mat3(uModel) * (uUseSkin ? mat3(skin) * aTangent.xyz : aTangent.xyz);
  vHandedness = aTangent.w;
  vWorldPosition = (uModel * localPosition).xyz;
  vShadowCoord = uLightViewProjection * uModel * localPosition;
  gl_Position = uViewProjection * uModel * localPosition;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vNormal; in vec2 vUv; in vec3 vTangent; in float vHandedness; in vec3 vWorldPosition; in vec4 vShadowCoord;
uniform vec3 uColor; uniform sampler2D uTexture; uniform sampler2D uNormalTexture;
uniform sampler2D uMetalRoughTexture; uniform sampler2D uEmissiveTexture;
uniform bool uUseTexture; uniform bool uUseNormal; uniform bool uUseMetalRough; uniform bool uUseEmissive;
uniform float uMetallic; uniform float uRoughness; uniform vec3 uEmissive;
uniform vec3 uLightToward; uniform vec3 uLightColor; uniform vec3 uAmbient; uniform vec3 uCameraPosition;
uniform sampler2D uShadowMap; uniform bool uUseShadow;
out vec4 outColor;
const float PI=3.14159265359;
void main() {
  vec3 N=normalize(vNormal);
  if (uUseNormal) { vec3 T=normalize(vTangent-N*dot(N,vTangent)); vec3 B=normalize(cross(N,T))*vHandedness;
    vec3 mapN=texture(uNormalTexture,vUv).xyz*2.0-1.0; N=normalize(mat3(T,B,N)*mapN); }
  vec3 base=uColor; if(uUseTexture) base*=texture(uTexture,vUv).rgb;
  float metallic=clamp(uMetallic,0.0,1.0), roughness=clamp(uRoughness,0.045,1.0);
  if(uUseMetalRough){vec4 mr=texture(uMetalRoughTexture,vUv); roughness*=mr.g; metallic*=mr.b;}
  vec3 V=normalize(uCameraPosition-vWorldPosition); vec3 L=normalize(uLightToward); vec3 H=normalize(V+L);
  float NoL=max(dot(N,L),0.0), NoV=max(dot(N,V),0.001), NoH=max(dot(N,H),0.0), VoH=max(dot(V,H),0.0);
  float a=roughness*roughness, a2=a*a; float d=a2/(PI*pow(NoH*NoH*(a2-1.0)+1.0,2.0));
  float k=pow(roughness+1.0,2.0)/8.0; float gv=NoV/(NoV*(1.0-k)+k), gl=NoL/(NoL*(1.0-k)+k);
  vec3 f0=mix(vec3(0.04),base,metallic); vec3 F=f0+(1.0-f0)*pow(1.0-VoH,5.0);
  vec3 spec=(d*gv*gl*F)/max(4.0*NoV*NoL,0.001); vec3 kd=(1.0-F)*(1.0-metallic);
  float shadow=1.0; if(uUseShadow){vec3 sc=vShadowCoord.xyz/vShadowCoord.w;sc=sc*0.5+0.5;if(sc.z>0.0&&sc.z<1.0&&sc.x>0.0&&sc.x<1.0&&sc.y>0.0&&sc.y<1.0){vec2 texel=1.0/vec2(textureSize(uShadowMap,0));float sum=0.0;for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){float depth=texture(uShadowMap,sc.xy+vec2(float(x),float(y))*texel).r;sum+=sc.z-0.0015<=depth?1.0:0.35;}shadow=sum/9.0;}}
  vec3 direct=(kd*base/PI+spec)*uLightColor*NoL*shadow;
  vec3 ambient=base*uAmbient*(1.0-metallic); vec3 emission=uEmissive;
  if(uUseEmissive) emission*=texture(uEmissiveTexture,vUv).rgb;
  vec3 color=ambient+direct+emission;
  color=color/(color+vec3(1.0)); color=pow(color,vec3(1.0/2.2));
  outColor=vec4(color,1.0);
}`;

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  private program: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null>;
  private defaultTexture: WebGLTexture;
  private stats: FrameStats = { drawn: 0, culled: 0 };
  private shadowMap?: DirectionalShadowMap;
  private lightViewProjection = new Float32Array(16);
  private clearColor: [number, number, number, number] = [0.52, 0.72, 0.9, 1];
  private disposed = false;
  private renderScale = 1;

  constructor(canvas: HTMLCanvasElement, options: { antialias?: boolean } = {}) {
    const gl = canvas.getContext("webgl2", { antialias: options.antialias ?? true, depth: true });
    if (!gl) throw new Error("WebGL 2 is not available in this browser or GPU driver.");
    this.gl = gl;
    this.canvas = canvas;
    this.program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    this.uniforms = {};
    for (const name of ["uModel", "uViewProjection", "uColor", "uTexture", "uUseTexture", "uLightToward", "uLightColor", "uAmbient", "uNormalTexture", "uMetalRoughTexture", "uEmissiveTexture", "uUseNormal", "uUseMetalRough", "uUseEmissive", "uMetallic", "uRoughness", "uEmissive", "uCameraPosition", "uLightViewProjection", "uShadowMap", "uUseShadow", "uUseSkin"]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
    this.uniforms.uBones = gl.getUniformLocation(this.program, "uBones[0]");
    const white = gl.createTexture();
    if (!white) throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.defaultTexture = white;
    gl.enable(gl.DEPTH_TEST);
    this.resize();
  }

  /**
   * Frees the shader program and the renderer's default texture. The shadow map is borrowed
   * through setShadowMap, so the caller owns and disposes it. Idempotent. Drawing after this throws.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gl.deleteProgram(this.program);
    this.gl.deleteTexture(this.defaultTexture);
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("Renderer is disposed");
  }

  // Matches the backing store to the CSS size and device pixel ratio. Returns true if it changed.
  resize(): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr * this.renderScale));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr * this.renderScale));
    if (this.canvas.width === w && this.canvas.height === h) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    this.gl.viewport(0, 0, w, h);
    return true;
  }

  /** Fraction of the native backing-store size to render at (quality preset). Range (0, 2]. */
  setRenderScale(scale: number): void {
    this.assertAlive();
    if (!(scale > 0 && scale <= 2)) throw new Error("render scale must be in (0, 2]");
    this.renderScale = scale;
    this.resize();
  }

  getRenderScale(): number {
    return this.renderScale;
  }

  setClearColor(r: number, g: number, b: number, a = 1): void {
    this.clearColor = [r, g, b, a];
  }

  // Clears and sets per-frame state. Call before any drawMesh for a frame.
  beginFrame(camera: PerspectiveCamera, light: DirectionalLight): void {
    this.assertAlive();
    const gl = this.gl;
    camera.aspect = this.canvas.width / Math.max(1, this.canvas.height);
    camera.update();
    gl.clearColor(...this.clearColor);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    const toward = normalize([-light.direction[0], -light.direction[1], -light.direction[2]]);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection, false, camera.viewProjection);
    gl.uniform3f(this.uniforms.uLightToward, toward[0], toward[1], toward[2]);
    gl.uniform3f(this.uniforms.uLightColor, ...light.color);
    gl.uniform3f(this.uniforms.uAmbient, ...light.ambient);
    gl.uniform3f(this.uniforms.uCameraPosition, ...camera.position);
    gl.uniform1i(this.uniforms.uTexture, 0);
    gl.uniform1i(this.uniforms.uNormalTexture, 1);
    gl.uniform1i(this.uniforms.uMetalRoughTexture, 2);
    gl.uniform1i(this.uniforms.uEmissiveTexture, 3);
    gl.uniform1i(this.uniforms.uShadowMap, 4);
    gl.uniformMatrix4fv(this.uniforms.uLightViewProjection, false, this.lightViewProjection);
    gl.uniform1i(this.uniforms.uUseShadow, this.shadowMap ? 1 : 0);
    if (this.shadowMap) { gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.shadowMap.texture); gl.activeTexture(gl.TEXTURE0); }
    this.stats = { drawn: 0, culled: 0 };
    this.frustumPlanes = camera.planes;
  }

  private frustumPlanes: PerspectiveCamera["planes"] = [];

  /** Attach a depth map rendered by DirectionalShadowMap. Supply the same light VP used for its depth pass. */
  setShadowMap(shadowMap: DirectionalShadowMap | undefined, lightViewProjection?: Float32Array<ArrayBuffer>): void {
    this.shadowMap = shadowMap;
    if (lightViewProjection) this.lightViewProjection = lightViewProjection;
  }

  // Draws a mesh unless its transformed bounds lie fully outside the frustum.
  drawMesh(mesh: Mesh, model: Mat4, material: Material): boolean {
    this.assertAlive();
    const visible = aabbInFrustum(this.frustumPlanes, ...transformedBounds(model, mesh.min, mesh.max));
    if (!visible) {
      this.stats.culled++;
      return false;
    }
    const gl = this.gl;
    gl.uniformMatrix4fv(this.uniforms.uModel, false, model);
    gl.uniform3f(this.uniforms.uColor, ...material.color);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, material.texture ?? this.defaultTexture);
    gl.uniform1i(this.uniforms.uUseTexture, material.texture ? 1 : 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, material.normalTexture ?? null);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, material.metallicRoughnessTexture ?? null);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, material.emissiveTexture ?? null);
    gl.uniform1i(this.uniforms.uUseNormal, material.normalTexture ? 1 : 0);
    gl.uniform1i(this.uniforms.uUseMetalRough, material.metallicRoughnessTexture ? 1 : 0);
    gl.uniform1i(this.uniforms.uUseEmissive, material.emissiveTexture ? 1 : 0);
    gl.uniform1f(this.uniforms.uMetallic, material.metallic ?? 0);
    gl.uniform1f(this.uniforms.uRoughness, material.roughness ?? 1);
    gl.uniform3f(this.uniforms.uEmissive, ...(material.emissive ?? [0,0,0]));
    const bones = material.boneMatrices;
    if (bones && (bones.length % 16 !== 0 || bones.length > 48 * 16)) throw new RangeError("Skin palette must contain at most 48 mat4 values");
    gl.uniform1i(this.uniforms.uUseSkin, bones && bones.length ? 1 : 0);
    if (bones && bones.length) gl.uniformMatrix4fv(this.uniforms.uBones, false, bones);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    this.stats.drawn++;
    return true;
  }

  endFrame(): FrameStats {
    this.assertAlive();
    return { ...this.stats };
  }
}

// World-space AABB of a local-space box under a model matrix.
function transformedBounds(m: Mat4, min: Vec3, max: Vec3): [Vec3, Vec3] {
  const outMin: Vec3 = [Infinity, Infinity, Infinity];
  const outMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p: Vec3 = [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
    const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
    outMin[0] = Math.min(outMin[0], x); outMax[0] = Math.max(outMax[0], x);
    outMin[1] = Math.min(outMin[1], y); outMax[1] = Math.max(outMax[1], y);
    outMin[2] = Math.min(outMin[2], z); outMax[2] = Math.max(outMax[2], z);
  }
  return [outMin, outMax];
}
