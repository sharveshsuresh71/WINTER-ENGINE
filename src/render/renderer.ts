// WebGL 2 forward renderer: depth-tested meshes, one directional light, optional texture,
// frustum culling per mesh, instanced draws, and an opt-in post-process pipeline (HDR scene,
// SSAO, bloom, ACES tone map; see post.ts). Model matrices must be rigid or uniformly scaled so
// the model matrix can be used for normals.
import { Mat4, Vec3, normalize } from "./math.js";
import { PerspectiveCamera, aabbInFrustum } from "./camera.js";
import { Mesh, InstancedMesh, createProgram } from "./gl.js";
import type { DirectionalShadowMap } from "./shadow.js";
import { PostProcess, PostSettings } from "./post.js";
import { GpuParticleSystem } from "./gpu-particles.js";
import type { Particle } from "../game/runtime/particles.js";
import type { EnvironmentMap } from "./environment.js";
import type { HLODHierarchy, ProxyMesh } from "../game/runtime/hlod.js";
import { HLODCuller } from "../game/runtime/hlod.js";
import type { Plane } from "./camera.js";

// Origin rebasing: keeps camera positions numerically stable far from the origin.
// The editor calls setOrigin() when the player moves far from (0,0,0); the renderer subtracts
// the offset from camera positions before uploading to the GPU.
export class OriginTracker {
  origin: Vec3 = [0, 0, 0];
  setOrigin(o: Vec3) { this.origin = [...o]; }
  toLocal(w: Vec3): Vec3 { return [w[0] - this.origin[0], w[1] - this.origin[1], w[2] - this.origin[2]]; }
}

export interface Material {
  color: [number, number, number];
  texture?: WebGLTexture | null;
  normalTexture?: WebGLTexture | null;
  metallicRoughnessTexture?: WebGLTexture | null;
  emissiveTexture?: WebGLTexture | null;
  metallic?: number;
  roughness?: number;
  emissive?: [number, number, number];
  /** Column-major joint matrices, up to 64 joints. Not used by drawInstanced. */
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
layout(location = 6) in vec4 aInst0;
layout(location = 7) in vec4 aInst1;
layout(location = 8) in vec4 aInst2;
layout(location = 9) in vec4 aInst3;
uniform bool uUseSkin; uniform mat4 uBones[64];
uniform bool uInstanced;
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
  mat4 model = uInstanced ? mat4(aInst0, aInst1, aInst2, aInst3) : uModel;
  mat4 skin = mat4(1.0);
  if (uUseSkin) { skin = mat4(0.0); float totalWeight=0.0; for (int i=0;i<4;i++) { uint j=min(aJoints[i],63u); skin += uBones[int(j)] * aWeights[i]; totalWeight += aWeights[i]; } skin = totalWeight>0.0001 ? skin/totalWeight : mat4(1.0); }
  vec4 localPosition = uUseSkin ? skin * vec4(aPosition,1.0) : vec4(aPosition,1.0);
  vec3 localNormal = uUseSkin ? mat3(skin) * aNormal : aNormal;
  vNormal = mat3(model) * localNormal;
  vUv = aUv;
  vTangent = mat3(model) * (uUseSkin ? mat3(skin) * aTangent.xyz : aTangent.xyz);
  vHandedness = aTangent.w;
  vWorldPosition = (model * localPosition).xyz;
  vShadowCoord = uLightViewProjection * model * localPosition;
  gl_Position = uViewProjection * model * localPosition;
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
// Image-based lighting.
uniform samplerCube uEnvRadiance; uniform samplerCube uEnvIrradiance;
uniform samplerCube uEnvPrefiltered; uniform sampler2D uEnvBrdfLut;
uniform float uEnvIntensity; uniform bool uUseEnv;
uniform bool uHdrOutput;   // true when the post-process pipeline tone-maps the frame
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
  // Image-based lighting: diffuse from irradiance, specular from prefiltered env + BRDF LUT.
  vec3 iblDiffuse = vec3(0.0); vec3 iblSpecular = vec3(0.0);
  if (uUseEnv) {
    iblDiffuse = texture(uEnvIrradiance, N).rgb * uEnvIntensity;
    vec3 R = reflect(-V, N);
    vec3 envColor = texture(uEnvPrefiltered, R, roughness).rgb;
    vec2 brdf = texture(uEnvBrdfLut, vec2(roughness, NoV)).rg;
    iblSpecular = envColor * (f0 * brdf.x + brdf.y) * uEnvIntensity;
  }
  vec3 ambient = uUseEnv ? iblDiffuse : base * uAmbient * (1.0 - metallic);
  vec3 emission = uEmissive;
  if(uUseEmissive) emission*=texture(uEmissiveTexture,vUv).rgb;
  vec3 color = ambient + direct + iblSpecular + emission;
  if(uHdrOutput){ outColor=vec4(color,1.0); return; }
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
  private drawCallCount = 0;
  private shadowMap?: DirectionalShadowMap;
  private environment?: EnvironmentMap;
  private lightViewProjection = new Float32Array(16);
  private clearColor: [number, number, number, number] = [0.52, 0.72, 0.9, 1];
  private disposed = false;
  private renderScale = 1;
  private post?: PostProcess;
  private postSettings?: PostSettings;
  private frameCamera?: PerspectiveCamera;
  private postSamples = 4;
  private particleRenderer?: GpuParticleSystem;
  // Origin rebasing offset: camera positions are stored in world space. The editor calls setOrigin()
  // when the player moves far from (0,0,0); the renderer subtracts this offset from camera positions
  // before uploading to the GPU, keeping positions numerically stable at large distances.
  origin: Vec3 = [0, 0, 0];
  setOrigin(o: Vec3) { this.origin = [...o]; }

  // HLOD (Hierarchical Level of Detail) support
  private hlodHierarchy?: HLODHierarchy;
  private hlodClusterMeshes = new Map<number, Mesh>(); // clusterId -> proxy mesh

  /** Sets the HLOD hierarchy for this frame. Call before beginFrame. */
  setHLODHierarchy(hierarchy: HLODHierarchy | undefined): void {
    this.hlodHierarchy = hierarchy;
    // Clean up old proxy meshes
    for (const mesh of this.hlodClusterMeshes.values()) {
      this.gl.deleteVertexArray(mesh.vao);
      for (const b of mesh.buffers) this.gl.deleteBuffer(b);
    }
    this.hlodClusterMeshes.clear();

    // Upload proxy meshes for clusters that have them
    if (hierarchy) {
      for (const cluster of hierarchy.clusters) {
        if (cluster.proxyMesh) {
          this.hlodClusterMeshes.set(cluster.id, this.uploadProxyMesh(cluster.proxyMesh));
        }
      }
    }
  }

  /** Uploads a proxy mesh to GPU. */
  private uploadProxyMesh(proxy: ProxyMesh): Mesh {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buffers: WebGLBuffer[] = [];

    const attrib = (loc: number, values: Float32Array, size: number) => {
      const buf = gl.createBuffer()!;
      buffers.push(buf);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };

    attrib(0, proxy.positions, 3);

    // Proxy meshes don't have normals/UVs - use defaults in shader
    // Add dummy normals if needed
    const normalData = new Float32Array(proxy.positions.length);
    for (let i = 0; i < normalData.length; i += 3) {
      normalData[i] = 0;
      normalData[i + 1] = 1;
      normalData[i + 2] = 0;
    }
    attrib(1, normalData, 3);

    const uvData = new Float32Array(proxy.positions.length / 3 * 2);
    attrib(2, uvData, 2);

    // Empty tangents
    const tangentData = new Float32Array(proxy.positions.length / 3 * 4);
    for (let i = 0; i < tangentData.length; i += 4) {
      tangentData[i] = 1;
      tangentData[i + 1] = 0;
      tangentData[i + 2] = 0;
      tangentData[i + 3] = 1;
    }
    attrib(3, tangentData, 4);

    // No joints/weights for proxy meshes
    gl.disableVertexAttribArray(4);
    gl.vertexAttribI4ui(4, 0, 0, 0, 0);
    gl.disableVertexAttribArray(5);
    gl.vertexAttrib4f(5, 1, 0, 0, 0);

    const ibo = gl.createBuffer()!;
    buffers.push(ibo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, proxy.indices, gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    // Group indices by material ID for multi-material rendering
    const materialIds = proxy.materialIds || new Uint32Array(proxy.triangleCount).fill(proxy.materialId || 0);
    const materialGroups = new Map<number, { start: number; count: number }>();
    let currentMaterial = materialIds[0];
    let groupStart = 0;
    for (let i = 1; i <= materialIds.length; i++) {
      if (i === materialIds.length || materialIds[i] !== currentMaterial) {
        materialGroups.set(currentMaterial, { start: groupStart * 3, count: (i - groupStart) * 3 });
        currentMaterial = materialIds[i];
        groupStart = i;
      }
    }

    return {
      vao,
      indexCount: proxy.indices.length,
      indexType: gl.UNSIGNED_INT,
      min: proxy.bounds.min,
      max: proxy.bounds.max,
      buffers,
      materialGroups,
    };
  }

  /** Renders the HLOD hierarchy for the current camera. Call after beginFrame. */
  drawHLOD(): number {
    this.assertAlive();
    if (this.lost || !this.hlodHierarchy || !this.frameCamera) return 0;

    const culler = new HLODCuller(this.hlodHierarchy);
    const result = culler.cullAndSelectLOD(
      this.frustumPlanes as Plane[],
      this.frameCamera.position,
      this.frameCamera.viewProjection,
      this.canvas.width,
      this.canvas.height
    );

    let calls = 0;
    for (const clusterId of result.visibleClusters) {
      const cluster = this.hlodHierarchy.clusters.find(c => c.id === clusterId);
      if (!cluster || !cluster.proxyMesh) continue;

      const mesh = this.hlodClusterMeshes.get(clusterId);
      if (!mesh) continue;

      // Use identity model matrix since proxy meshes are in world space
      const model = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
      this.gl.uniform1i(this.uniforms.uInstanced, 0);
      this.gl.uniformMatrix4fv(this.uniforms.uModel, false, model);
      this.gl.uniform1i(this.uniforms.uUseSkin, 0);

      this.gl.bindVertexArray(mesh.vao);

      // Render each material group separately
      if (mesh.materialGroups && mesh.materialGroups.size > 0) {
        for (const [materialId, group] of mesh.materialGroups) {
          // Apply material based on materialId
          const material: Material = this.getMaterialForId(materialId);
          this.applyMaterial(material);
          
          this.gl.drawElements(this.gl.TRIANGLES, group.count, mesh.indexType, group.start);
          calls++;
          this.drawCallCount++;
        }
      } else {
        // Fallback: single material
        const material: Material = {
          color: [0.8, 0.8, 0.8],
          texture: undefined,
          normalTexture: undefined,
          metallicRoughnessTexture: undefined,
          emissiveTexture: undefined,
          metallic: 0,
          roughness: 1,
        };
        this.applyMaterial(material);
        this.gl.drawElements(this.gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0);
        calls++;
        this.drawCallCount++;
      }

      this.gl.bindVertexArray(null);
    }

    this.stats.drawn += calls;
    return calls;
  }
  // WebGL context loss: the browser can drop the context (driver reset, GPU sleep). Every GL object dies
  // with it. While lost, the renderer issues no GL calls. On restore it rebuilds its own objects, then tells
  // the application, which owns the meshes and textures and must upload them again.
  private lost = false;
  private readonly restoreListeners = new Set<() => void>();
  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();   // without this the browser never sends webglcontextrestored
    this.lost = true;
  };
  private readonly handleContextRestored = (): void => {
    this.rebuildAfterRestore();
  };

  constructor(canvas: HTMLCanvasElement, options: { antialias?: boolean } = {}) {
    const gl = canvas.getContext("webgl2", { antialias: options.antialias ?? true, depth: true });
    if (!gl) throw new Error("WebGL 2 is not available in this browser or GPU driver.");
    this.gl = gl;
    this.canvas = canvas;
    // A canvas that is sized only by its backing store (no inline or stylesheet size) has a CSS box equal to
    // its backing store. Render scale changes the backing store, so that box would feed back into the next
    // resize and shrink the canvas each time. Pin such a canvas to the size it has now. A canvas sized by CSS
    // or by its layout (the editor viewport is 100% of its container) has a CSS box of its own and is left alone.
    const sizedByBackingStore = canvas.clientWidth === canvas.width && canvas.clientHeight === canvas.height;
    if (sizedByBackingStore && canvas.style.width === "" && canvas.style.height === "" && canvas.width > 0 && canvas.height > 0) {
      canvas.style.width = `${canvas.width}px`;
      canvas.style.height = `${canvas.height}px`;
    }
    this.buildGlState();
    canvas.addEventListener("webglcontextlost", this.handleContextLost, false);
    canvas.addEventListener("webglcontextrestored", this.handleContextRestored, false);
    gl.enable(gl.DEPTH_TEST);
    this.resize();
  }

  // Creates the shader program, its uniform locations and the default texture. Used at construction and
  // again after a context restore, because the old handles are gone.
  private buildGlState(): void {
    const gl = this.gl;
    this.program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    this.uniforms = {};
    for (const name of ["uModel", "uViewProjection", "uColor", "uTexture", "uUseTexture", "uLightToward", "uLightColor", "uAmbient", "uNormalTexture", "uMetalRoughTexture", "uEmissiveTexture", "uUseNormal", "uUseMetalRough", "uUseEmissive", "uMetallic", "uRoughness", "uEmissive", "uCameraPosition", "uLightViewProjection", "uShadowMap", "uUseShadow", "uUseSkin", "uInstanced", "uHdrOutput", "uEnvRadiance", "uEnvIrradiance", "uEnvPrefiltered", "uEnvBrdfLut", "uEnvIntensity", "uUseEnv"]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
    this.uniforms.uBones = gl.getUniformLocation(this.program, "uBones[0]");
    const white = gl.createTexture();
    if (!white) throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.defaultTexture = white;
  }

  // Runs after the browser restores a lost context. Rebuilds the renderer's objects, drops the shadow map
  // (its textures are gone; the caller sets it again), and tells every listener.
  private rebuildAfterRestore(): void {
    if (this.disposed) return;
    const gl = this.gl;
    this.buildGlState();
    gl.enable(gl.DEPTH_TEST);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.post = this.postSettings ? new PostProcess(gl, { samples: this.postSamples }) : undefined;
    this.shadowMap = undefined;
    // The environment's GL texture handles died with the context. Drop the reference so nothing
    // binds stale handles; the caller re-creates the map and calls setEnvironment() again.
    this.environment = undefined;
    this.particleRenderer = undefined;
    this.lost = false;
    for (const listener of [...this.restoreListeners]) {
      try {
        listener();
      } catch (err) {
        console.error("Renderer restore listener failed", err);
      }
    }
  }

  /** True between a context loss and its restore. Nothing is drawn while true. */
  isContextLost(): boolean {
    return this.lost;
  }

  /**
   * Calls `listener` after the context is restored. Upload meshes, textures and the shadow map again here,
   * because their GL handles were lost. Returns a function that removes the listener.
   */
  onContextRestored(listener: () => void): () => void {
    this.restoreListeners.add(listener);
    return () => this.restoreListeners.delete(listener);
  }

  /**
   * Frees the shader program, the renderer's default texture and any post-process targets. The
   * shadow map is borrowed through setShadowMap, so the caller owns and disposes it. Idempotent.
   * Drawing after this throws.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener("webglcontextlost", this.handleContextLost, false);
    this.canvas.removeEventListener("webglcontextrestored", this.handleContextRestored, false);
    this.restoreListeners.clear();
    this.particleRenderer?.dispose();
    this.particleRenderer = undefined;
    this.post?.dispose();
    this.post = undefined;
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

  /**
   * Turns the post-process pipeline on (SSAO, bloom, ACES tone map through an HDR target) or off
   * (null). Off restores the original inline tone map. The settings take effect on the next frame.
   */
  setPostProcess(settings: PostSettings | null, options: { samples?: number } = {}): void {
    this.assertAlive();
    if (settings === null) {
      this.post?.dispose();
      this.post = undefined;
      this.postSettings = undefined;
      return;
    }
    this.postSamples = options.samples ?? 4;
    if (!this.post) this.post = new PostProcess(this.gl, { samples: this.postSamples });
    this.postSettings = { ...settings };
  }

  /** What the post-process pipeline is actually using, or null when it is off. */
  postProcessInfo(): { hdr: boolean; samples: number; bloom: boolean; ssao: boolean } | null {
    if (!this.post || !this.postSettings) return null;
    return { hdr: this.post.hdr, samples: this.post.samples, bloom: this.postSettings.bloom, ssao: this.postSettings.ssao };
  }

  /** Number of draw calls issued since the last beginFrame (an instanced draw counts once). */
  drawCalls(): number {
    return this.drawCallCount;
  }

  // Clears and sets per-frame state. Call before any drawMesh for a frame.
  beginFrame(camera: PerspectiveCamera, light: DirectionalLight): void {
    this.assertAlive();
    if (this.lost) return;
    const gl = this.gl;
    camera.aspect = this.canvas.width / Math.max(1, this.canvas.height);
    camera.update();
    this.frameCamera = camera;
    if (this.post) this.post.bindScene(this.canvas.width, this.canvas.height);
    const cc = this.clearColor;
    // The post path stores linear values, so the clear colour is converted from sRGB first.
    const clear: [number, number, number, number] = this.post
      ? [Math.pow(cc[0], 2.2), Math.pow(cc[1], 2.2), Math.pow(cc[2], 2.2), cc[3]]
      : cc;
    gl.clearColor(...clear);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    const toward = normalize([-light.direction[0], -light.direction[1], -light.direction[2]]);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection, false, camera.viewProjection);
    gl.uniform3f(this.uniforms.uLightToward, toward[0], toward[1], toward[2]);
    gl.uniform3f(this.uniforms.uLightColor, ...light.color);
    gl.uniform3f(this.uniforms.uAmbient, ...light.ambient);
    // Apply origin rebasing: camera position is in world space, convert to rebased local space
    // so rendering stays numerically stable far from the origin.
    const camPos: Vec3 = this.origin ? [camera.position[0] - this.origin[0], camera.position[1] - this.origin[1], camera.position[2] - this.origin[2]] : camera.position;
    gl.uniform3f(this.uniforms.uCameraPosition, ...camPos);
    gl.uniform1i(this.uniforms.uTexture, 0);
    gl.uniform1i(this.uniforms.uNormalTexture, 1);
    gl.uniform1i(this.uniforms.uMetalRoughTexture, 2);
    gl.uniform1i(this.uniforms.uEmissiveTexture, 3);
    gl.uniform1i(this.uniforms.uShadowMap, 4);
    gl.uniform1i(this.uniforms.uHdrOutput, this.post ? 1 : 0);
    gl.uniform1i(this.uniforms.uInstanced, 0);
    gl.uniformMatrix4fv(this.uniforms.uLightViewProjection, false, this.lightViewProjection);
    gl.uniform1i(this.uniforms.uUseShadow, this.shadowMap ? 1 : 0);
    if (this.shadowMap) { gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.shadowMap.texture); gl.activeTexture(gl.TEXTURE0); }
    // Image-based lighting: bind the environment cubemaps and BRDF LUT to texture units 5-8.
    // With no environment attached, uUseEnv stays 0 and the shader uses the flat ambient term,
    // which is byte-identical to the pre-IBL lighting path.
    const env = this.environment;
    const useEnv = !!(env && env.enabled);
    gl.uniform1i(this.uniforms.uUseEnv, useEnv ? 1 : 0);
    gl.uniform1i(this.uniforms.uEnvRadiance, 5);
    gl.uniform1i(this.uniforms.uEnvIrradiance, 6);
    gl.uniform1i(this.uniforms.uEnvPrefiltered, 7);
    gl.uniform1i(this.uniforms.uEnvBrdfLut, 8);
    gl.uniform1f(this.uniforms.uEnvIntensity, useEnv ? env!.intensity : 1);
    if (useEnv) {
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_CUBE_MAP, env!.radiance);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_CUBE_MAP, env!.irradiance);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_CUBE_MAP, env!.prefiltered);
      gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, env!.brdfLut);
      gl.activeTexture(gl.TEXTURE0);
    }
    this.stats = { drawn: 0, culled: 0 };
    this.drawCallCount = 0;
    this.frustumPlanes = camera.planes;
  }

  private frustumPlanes: PerspectiveCamera["planes"] = [];

  /** Attach a depth map rendered by DirectionalShadowMap. Supply the same light VP used for its depth pass. */
  setShadowMap(shadowMap: DirectionalShadowMap | undefined, lightViewProjection?: Float32Array<ArrayBuffer>): void {
    this.shadowMap = shadowMap;
    if (lightViewProjection) this.lightViewProjection = lightViewProjection;
  }

  /**
   * Attach an environment map for image-based lighting, or undefined/null to fall back to the
   * flat ambient term. The renderer borrows the map (the caller owns and disposes it), so replacing
   * one map with another never leaks: dispose the old map yourself after calling this.
   */
  setEnvironment(environment: EnvironmentMap | undefined | null): void {
    this.assertAlive();
    // Unbind old environment's textures from texture units 5-8 to avoid INVALID_OPERATION
    // when the old environment is disposed while its textures are still bound.
    const oldEnv = this.environment;
    if (oldEnv && oldEnv !== environment) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    this.environment = environment ?? undefined;
  }

  // Draws a mesh unless its transformed bounds lie fully outside the frustum.
  drawMesh(mesh: Mesh, model: Mat4, material: Material): boolean {
    this.assertAlive();
    if (this.lost) return false;
    const visible = aabbInFrustum(this.frustumPlanes, ...transformedBounds(model, mesh.min, mesh.max));
    if (!visible) {
      this.stats.culled++;
      return false;
    }
    const gl = this.gl;
    gl.uniform1i(this.uniforms.uInstanced, 0);
    gl.uniformMatrix4fv(this.uniforms.uModel, false, model);
    this.applyMaterial(material);
    const bones = material.boneMatrices;
    if (bones && (bones.length % 16 !== 0 || bones.length > 64 * 16)) throw new RangeError("Skin palette must contain at most 64 mat4 values");
    gl.uniform1i(this.uniforms.uUseSkin, bones && bones.length ? 1 : 0);
    if (bones && bones.length) gl.uniformMatrix4fv(this.uniforms.uBones, false, bones);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    this.stats.drawn++;
    this.drawCallCount++;
    return true;
  }

  /**
   * Draws every instance of an instanced mesh in one call. Instances are not culled individually:
   * the caller sets the count with setInstances (see gl.ts) and is responsible for keeping
   * instances in view. Instanced meshes do not cast shadows and do not skin.
   */
  drawInstanced(mesh: InstancedMesh, material: Material): boolean {
    this.assertAlive();
    if (this.lost) return false;
    if (mesh.instanceCount === 0) return false;
    const gl = this.gl;
    gl.uniform1i(this.uniforms.uInstanced, 1);
    this.applyMaterial(material);
    gl.uniform1i(this.uniforms.uUseSkin, 0);
    gl.bindVertexArray(mesh.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0, mesh.instanceCount);
    gl.bindVertexArray(null);
    gl.uniform1i(this.uniforms.uInstanced, 0);
    gl.activeTexture(gl.TEXTURE0);
    this.stats.drawn++;
    this.drawCallCount++;
    return true;
  }

  // Binds textures and sets the material uniforms. Skinning is handled by drawMesh.
  private applyMaterial(material: Material): void {
    const gl = this.gl;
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
    gl.uniform3f(this.uniforms.uEmissive, ...(material.emissive ?? [0, 0, 0]));
  }

  /** Returns a material for a given material ID. Falls back to default gray material. */
  private getMaterialForId(materialId: number): Material {
    // Material ID 0 is the default gray material
    if (materialId <= 0) {
      return {
        color: [0.8, 0.8, 0.8],
        texture: undefined,
        normalTexture: undefined,
        metallicRoughnessTexture: undefined,
        emissiveTexture: undefined,
        metallic: 0,
        roughness: 1,
      };
    }
    // In a full implementation, this would look up a material registry
    // For now, generate a deterministic color based on material ID
    const hue = (materialId * 137.508) % 360; // Golden angle for good distribution
    const h = hue / 360;
    const s = 0.6;
    const l = 0.5;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h * 6) % 2 - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 1/6) { r = c; g = x; b = 0; }
    else if (h < 2/6) { r = x; g = c; b = 0; }
    else if (h < 3/6) { r = 0; g = c; b = x; }
    else if (h < 4/6) { r = 0; g = x; b = c; }
    else if (h < 5/6) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    r = Math.round((r + m) * 255) / 255;
    g = Math.round((g + m) * 255) / 255;
    b = Math.round((b + m) * 255) / 255;
    return {
      color: [r, g, b],
      texture: undefined,
      normalTexture: undefined,
      metallicRoughnessTexture: undefined,
      emissiveTexture: undefined,
      metallic: 0,
      roughness: 1,
    };
  }

  /** Draws a ParticleEmitter snapshot with a GPU-streamed point-sprite pass. Call after beginFrame. */
  drawParticles(particles: readonly Particle[], options: { color?: [number, number, number, number]; pointScale?: number } = {}): number {
    this.assertAlive();
    if (this.lost || particles.length === 0 || !this.frameCamera) return 0;
    this.particleRenderer ??= new GpuParticleSystem(this.gl);
    // The list IS the simulation (editor presets and the effects system run the deterministic CPU
    // ParticleEmitter), so stream these exact particles through the sprite pass; running the
    // system's own GPU simulation here would ignore the caller's particles and draw nothing.
    const calls = this.particleRenderer.drawSnapshot(this.gl, particles, this.frameCamera.viewProjection, options);
    this.drawCallCount += calls;
    return calls;
  }

  /** Draws particles from a PlaySession using its GPU particle system (if available). Call after beginFrame. */
  drawPlaySessionParticles(session: { 
    ensureGpuParticleSystem: (gl: WebGL2RenderingContext) => void; 
    drawGpuParticles?: (gl: WebGL2RenderingContext, viewProjection: Float32Array) => number;
    renderParticles?: (renderer: { drawParticles: (particles: readonly any[], options?: { color?: [number, number, number, number]; pointScale?: number }) => number }) => number;
  }): number {
    this.assertAlive();
    if (this.lost || !this.frameCamera) return 0;
    session.ensureGpuParticleSystem(this.gl);
    
    // Prefer the GPU path if available
    if (session.drawGpuParticles) {
      return session.drawGpuParticles(this.gl, this.frameCamera.viewProjection);
    }
    
    // Fallback to CPU path
    if (session.renderParticles) {
      return session.renderParticles(this);
    }
    return 0;
  }

  endFrame(): FrameStats {
    this.assertAlive();
    if (this.lost) return { ...this.stats };
    if (this.post && this.postSettings && this.frameCamera) {
      const cam = this.frameCamera;
      this.post.compose(
        { projection: cam.projection, fovy: cam.fovy, aspect: cam.aspect, near: cam.near, far: cam.far },
        this.postSettings,
        this.canvas.width,
        this.canvas.height,
      );
      this.gl.useProgram(this.program);
    }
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
