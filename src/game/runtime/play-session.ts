import type { Vec3, Quat, Handle, World3D, CharacterController, BodyDesc, PhysicsError, HeightFieldDesc } from '../../physics/world3d.js';
import { AnimationStateMachine, type StateDef, type TransitionDef, type ParameterValue } from './animation-state-machine.js';
import type { AnimationClip, Skeleton } from './animation.js';
import { solveTwoBoneIK } from './ik.js';
import { RecastRuntime, NavMesh as RecastNavMesh } from '../../game/recast-navigation/native.js';
import { NavigationAgent } from '../../game/recast-navigation/navigation-agent.js';
import { ParticleEmitter, type ParticleEmitterOptions } from './particles.js';
import { GpuParticleSystem } from '../../render/gpu-particles.js';
import { buildSkinPalette } from './animation.js';
import { profiler } from '../../engine/profiler.js';

/**
 * Decodes standard base64 without importing `node:buffer`. The editor loads this module directly in
 * the browser (desktop/ui/app.js imports PlaySession), where `node:*` built-ins cannot be resolved
 * and the import fails the whole module graph. The navmesh baker writes standard base64 with
 * Buffer.toString("base64") (desktop-electron/backend/navmesh.cjs), so Node keeps using its Buffer
 * global for byte-identical behaviour and browsers decode with atob.
 */
function decodeBase64(data: string): Uint8Array<ArrayBuffer> {
  const g = globalThis as unknown as {
    Buffer?: { from(value: string, encoding: string): Uint8Array };
    atob?: (value: string) => string;
  };
  if (g.Buffer) return g.Buffer.from(data, 'base64') as unknown as Uint8Array<ArrayBuffer>;
  if (typeof g.atob === 'function') {
    const binary = g.atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  throw new Error('base64 decoding is unavailable: this environment provides neither Buffer nor atob');
}

/**
 * Play mode, shared by the engine and the desktop editor.
 *
 * A PlaySession takes resolved scene entities (world-space pose plus physics components), builds
 * the Jolt world through an injected factory, and each step() advances physics and reports the
 * simulated pose of every moving entity. The editor reads `overrides` to draw the simulation and
 * calls stop() to tear the world down. The session holds no scene data of its own, so restoring
 * the pre-Play scene stays the caller's job.
 */

export interface PlayBodySpec {
  motion: 'dynamic' | 'kinematic' | 'static';
  shape: 'box' | 'sphere' | 'capsule';
  halfExtents?: Vec3;   // box, local to the entity, before scale
  radius?: number;      // sphere / capsule, before scale
  halfHeight?: number;  // capsule cylinder half height, before scale
  mass?: number;
}

export interface PlayCharacterSpec {
  radius: number;
  halfHeight: number;
  moveSpeed: number;  // m/s
  jumpSpeed: number;  // m/s
}

/**
 * A constraint on an entity joins that entity's body to the body of `target`. Anchors are world space
 * at the start of play. Hinge: rotation about `axis`. Distance: keeps the two anchors between the limits.
 */
export type PlayConstraintSpec =
  | { kind: 'hinge'; target: string; anchor: Vec3; axis: Vec3; limits?: [number, number] }
  | { kind: 'distance'; target: string; anchorA: Vec3; anchorB: Vec3; minDistance?: number; maxDistance?: number };

export interface PlayEntity {
  id: string;
  name: string;
  hasParent: boolean;
  body?: PlayBodySpec;
  constraint?: PlayConstraintSpec;
  character?: PlayCharacterSpec;
  /** Terrain collider: a pre-built heightfield description. PlaySession adds it as a static body. */
  terrain?: HeightFieldDesc;
  /** Animation state machine: drives clip selection based on character parameters. */
  animation?: PlayAnimationSpec;
  /** Navmesh collider: baked Recast/Detour navmesh data as base64 (exported via NavMesh.export()).
   *  PlaySession loads this into a RecastRuntime and exposes navigation queries. */
  navmesh?: { data: string; cellSize?: number; agentHeight?: number; agentRadius?: number };
  /** Crowd navigation agent: follows paths on a navmesh entity. */
  crowd?: {
    radius: number;           // agent radius in metres
    height: number;           // agent height in metres
    speed: number;            // max speed in m/s
    acceleration: number;     // max acceleration in m/s^2
    navmeshEntityId?: number; // navmesh entity to navigate on (defaults to first navmesh)
    patrolPoints?: Array<{ x: number; z: number }>; // patrol waypoints (x,z)
  };
  /** Particle effect: named effect from the particle presets. PlaySession simulates and renders it. */
  particleEffect?: { name: string };
  position: Vec3;   // world space, at rest
  rotation: Quat;
  scale: Vec3;
}

/** Animation state machine definition supplied with a character entity. */
export interface PlayAnimationSpec {
  skeleton: unknown;     // joint hierarchy (opaque to PlaySession, interpreted by the renderer)
  clips: Record<string, unknown>;  // clip name -> clip data
  states: StateDef[];
  transitions: TransitionDef[];
  parameters?: Record<string, ParameterValue>;
  initial: string;
  /** Optional two-bone IK limb spec: upper/lower/end joints name indices into the skeleton's node list,
   *  plus a pole target and effector target in world space. PlaySession solves IK each step and
   *  exposes the solved joint positions via ikSolution() so the renderer can apply them to skinned poses. */
  ik?: {
    upperJointIndex: number;  // e.g. shoulder joint index
    lowerJointIndex: number;  // e.g. elbow joint index
    endJointIndex: number;    // e.g. hand joint index
    poleTarget: Vec3;         // bend direction pole (world space)
    effectorTarget: Vec3;     // hand target position (world space)
  };
}

/** Solved two-bone IK result for one animated entity. */
export interface IKSolution {
  entityId: string;
  upperJointIndex: number;
  lowerJointIndex: number;
  endJointIndex: number;
  mid: Vec3;        // solved mid-joint position (world space)
  end: Vec3;        // solved end-joint position (world space)
  reachable: boolean;
}

export interface PlayPose {
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
}

export interface PlayInput {
  /** World-space horizontal direction [x, z]. Normalised by the controller; zero means stand still. */
  direction?: [number, number];
  /** Request a jump this step. Ignored unless the character is grounded. */
  jump?: boolean;
}

export type WorldFactory = (options: { gravity: Vec3 }) => Promise<World3D>;

export interface PlayStartOptions {
  createWorld: WorldFactory;
  gravity?: Vec3;
  /** Recast/Detour WASM bytes. Required when any entity has a navmesh component. */
  navWasm?: Uint8Array;
}

export const MAX_STEP_SECONDS = 0.05;

/**
 * Gameplay events, addressed by stable entity id (the id from the scene), never by a physics
 * handle. Physics handles are an implementation detail of the session.
 */
export type PlayEvent =
  | { type: 'characterLanded'; entityId: string }
  | { type: 'characterLeftGround'; entityId: string }
  | { type: 'characterContact'; entityId: string; otherId: string | null }
  /** Two rigid bodies started touching. Ids are null for a body this session does not own. */
  | { type: 'contactAdded'; aId: string | null; bId: string | null };

export type PlayEventListener = (event: PlayEvent) => void;

function maxAbs(v: Vec3): number {
  return Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
}

/**
 * Converts keyboard axes into a world-space direction for a camera at `yaw`. `forward` and
 * `right` are -1, 0 or 1. Forward points away from the camera and right is to its right.
 */
export function cameraRelativeDirection(forward: number, right: number, yaw: number): [number, number] {
  const fwd: [number, number] = [-Math.sin(yaw), -Math.cos(yaw)];
  const rgt: [number, number] = [Math.cos(yaw), -Math.sin(yaw)];
  return [fwd[0] * forward + rgt[0] * right, fwd[1] * forward + rgt[1] * right];
}

export class PlaySession {
  private worldRef: World3D | null;
  private bodies = new Map<string, Handle>();
  // Physics handle -> entity id. Lets world events be reported under the scene's stable ids.
  private idByHandle = new Map<Handle, string>();
  private listeners = new Set<PlayEventListener>();
  /** Listener calls that threw. The simulation keeps running; the count is kept for diagnosis. */
  listenerErrors = 0;
  private scales = new Map<string, Vec3>();
  private motions = new Map<string, Motion>();
  private terrains = new Map<string, Handle>(); // terrain entity id -> static heightfield body handle
  private animationMachines = new Map<string, AnimationStateMachine>(); // entity id -> state machine
  private animationPoses = new Map<string, { state: string; phase: number; transitionProgress: number }>(); // entity id -> last evaluated pose info
  private ikSpecs = new Map<string, PlayAnimationSpec['ik']>(); // entity id -> IK limb spec
  private ikSolutions = new Map<string, IKSolution>(); // entity id -> solved IK output
  private navRuntime: RecastRuntime | null = null;    // shared Recast runtime for all navmesh entities
  private navMeshes = new Map<string, RecastNavMesh>(); // entity id -> navmesh handle
  private crowdAgents = new Map<string, NavigationAgent>(); // entity id -> crowd agent
  private crowdPatrolIndex = new Map<string, number>(); // entity id -> current patrol point index
  private entities = new Map<string, PlayEntity>(); // entity id -> entity spec
  private controller: CharacterController | null = null;
  private characterId: string | null = null;
  private moveSpeed = 4;
  private _grounded = false;
  private _overrides = new Map<string, PlayPose>();
  private heading = 0;   // character yaw, radians; 0 faces +z
  private _failed = false;
  private errorSnapshot: PhysicsError[] = [];
  private particleEmitters = new Map<string, ParticleEmitter>();
  private gpuParticleSystem: GpuParticleSystem | null = null;
  private bonePalettes = new Map<string, Float32Array>(); // entity id -> flat bone palette (skin joints * 16 floats)
  // Time-based emission accumulators for GPU particle system (handles rates < 60/s correctly)
  private gpuEmissionAccumulators = new Map<string, number>();

  // Particle effect presets (matching editor presets)
  private static readonly PARTICLE_PRESETS: Record<string, ParticleEmitterOptions> = {
    smoke: { rate: 15, lifetime: [1.5, 3.0], speed: [0.3, 1.0], gravity: [0, 0.5, 0], maxParticles: 512 },
    fire: { rate: 30, lifetime: [0.3, 0.7], speed: [0.8, 2.0], gravity: [0, -3, 0], maxParticles: 512 },
    spark: { rate: 8, lifetime: [0.2, 0.5], speed: [1.5, 4.0], gravity: [0, -9.81, 0], maxParticles: 256 },
    magic: { rate: 20, lifetime: [0.8, 1.5], speed: [0.2, 0.8], gravity: [0, -0.5, 0], maxParticles: 512 },
  };

  private constructor(world: World3D) {
    this.worldRef = world;
  }

  /** Builds the world and every entity's physics components. On failure the world is destroyed. */
  static async start(entities: PlayEntity[], options: PlayStartOptions): Promise<PlaySession> {
    const physics = entities.filter((e) => e.body || e.character || e.terrain || e.animation || e.navmesh || e.crowd);
    // Navmesh entities are processed first: a crowd agent navigates on one, and a scene lists its
    // entities in authoring order, so a crowd entity that happens to be listed before its navmesh
    // must still find it. Navmeshes add no bodies, so body creation order is unchanged.
    const ordered = [...physics.filter((e) => e.navmesh), ...physics.filter((e) => !e.navmesh)];
    for (const e of ordered) {
      if (e.hasParent) throw new Error(`"${e.name}" has a parent; physics entities must be at the root of the hierarchy`);
    }
    const characters = physics.filter((e) => e.character);
    if (characters.length > 1) throw new Error('a scene can have only one player character');
    const navEntities = physics.filter((e) => e.navmesh);
    if (navEntities.length > 0 && !options.navWasm) {
      throw new Error('scene has navmesh entities but no navWasm was provided to PlaySession.start');
    }

    const world = await options.createWorld({ gravity: options.gravity ?? [0, -9.81, 0] });
    const session = new PlaySession(world);
    try {
      if (navEntities.length > 0 && options.navWasm) {
        session.navRuntime = await RecastRuntime.create(options.navWasm as Uint8Array<ArrayBuffer>);
      }
      for (const e of ordered) session.addEntity(world, e);
      for (const e of entities) if (e.constraint) session.addConstraintFor(world, e);
    } catch (err) {
      session.stop();
      throw err;
    }
    return session;
  }

  private addEntity(world: World3D, e: PlayEntity): void {
    const s = e.scale;
    this.scales.set(e.id, [...s] as Vec3);
    this.entities.set(e.id, e);
    if (e.body) {
      const b = e.body;
      this.motions.set(e.id, b.motion);
      const desc: Partial<BodyDesc> & Record<string, unknown> = { motion: b.motion, position: e.position, rotation: e.rotation };
      if (b.shape === 'box') {
        const h = b.halfExtents ?? [0.5, 0.5, 0.5];
        desc.shape = 'box';
        desc.halfExtents = [h[0] * s[0], h[1] * s[1], h[2] * s[2]];
      } else if (b.shape === 'sphere') {
        desc.shape = 'sphere';
        desc.radius = (b.radius ?? 0.5) * maxAbs(s);
      } else {
        desc.shape = 'capsule';
        desc.radius = (b.radius ?? 0.5) * Math.max(s[0], s[2]);
        desc.halfHeight = (b.halfHeight ?? 0.5) * s[1];
      }
      if (b.mass != null) desc.mass = b.mass;
      const handle = world.addBody(desc as BodyDesc);
      this.bodies.set(e.id, handle);
      this.idByHandle.set(handle, e.id);
    } else if (e.character) {
      const c = e.character;
      this.controller = world.createCharacterController({
        position: e.position,
        radius: c.radius * Math.max(s[0], s[2]),
        halfHeight: c.halfHeight * s[1],
        jumpSpeed: c.jumpSpeed,
      });
      this.idByHandle.set(this.controller.handle, e.id);
      this.characterId = e.id;
      this.moveSpeed = c.moveSpeed;
      // Start facing where the entity was authored (yaw about the Y axis).
      this.heading = 2 * Math.atan2(e.rotation[1], e.rotation[3]);
    } else if (e.terrain) {
      // A terrain is a static heightfield collider. Rebuild the grid from the authored definition
      // so the runtime collider matches the rendered terrain exactly, then place it at the
      // entity's transform position and scale. Scale is folded into cell size (a heightfield is a
      // square grid, so non-uniform scale is approximated by the largest horizontal scale).
      const horizontalScale = Math.max(s[0], s[2]);
      const cellSize = (e.terrain.cellSize ?? 1) * (horizontalScale > 0 && horizontalScale !== 1 ? horizontalScale : 1);
      const hf: HeightFieldDesc = {
        heights: e.terrain.heights,
        sampleCount: e.terrain.sampleCount,
        cellSize,
        position: [...e.position],
      };
      const handle = world.addHeightField(hf);
      this.terrains.set(e.id, handle);
      this.idByHandle.set(handle, e.id);
    } else if (e.navmesh) {
      // A navmesh is baked Recast/Detour data stored as base64. Load it into the shared Recast
      // runtime so navigation queries (nearestPoint, findPath) can be served during gameplay.
      if (!this.navRuntime) throw new Error(`entity ${e.id} has navmesh data but no Recast runtime`);
      const bytes = decodeBase64(e.navmesh.data);
      const navMesh = this.navRuntime.loadNavMesh(bytes);
      this.navMeshes.set(e.id, navMesh);
    }
    if (e.crowd) {
      // A crowd agent navigates using a navmesh entity. The agent's navmesh entity id is stored
      // in crowd.navmeshEntityId (defaults to the first navmesh entity in the scene).
      const c = e.crowd;
      const navmeshEntityId = c.navmeshEntityId ?? undefined;
      // Scene ids are numbers while hand-authored ids may be strings, and navMeshes is keyed by
      // whatever id the scene carried. Match on the string form of both sides so either spelling of
      // the same id finds its navmesh; with no id given, the first navmesh wins, as before.
      const wanted = navmeshEntityId !== undefined ? String(navmeshEntityId) : null;
      const navMesh = wanted !== null
        ? [...this.navMeshes.entries()].find(([id]) => String(id) === wanted)?.[1]
        : this.navMeshes.values().next().value;
      if (!navMesh) {
        throw new Error(`crowd entity ${e.id} has no navmesh to navigate on`);
      }
      const agent = new NavigationAgent(navMesh, [...e.position] as [number, number, number], {
        speed: c.speed,
        acceleration: c.acceleration,
        stoppingDistance: 0.5,
        waypointTolerance: 0.2,
        avoidanceRadius: c.radius,
        avoidanceWeight: 1.0,
        maxPathPoints: 256,
      });
      // Start patrolling immediately if patrol points are defined
      if (c.patrolPoints && c.patrolPoints.length > 0) {
        const wp = c.patrolPoints[0];
        agent.setDestination([wp.x, e.position[1], wp.z]);
        this.crowdPatrolIndex.set(e.id, 1 % c.patrolPoints.length);
      }
      this.crowdAgents.set(e.id, agent);
    }
    if (e.animation) {
      // Build an AnimationStateMachine from the authored definition.
      // def.clips contains the actual glTF/Ozz clip data (duration, tracks) keyed by state name.
      const def = e.animation;
      const clipMap = def.clips as Record<string, AnimationClip>;
      const states: StateDef[] = def.states.map((s) => {
        const clip = clipMap[s.name];
        if (!clip) {
          throw new Error(`Animation state "${s.name}" references missing clip in animation.clips`);
        }
        return {
          name: s.name,
          clip,
          loop: s.loop ?? clip.loop ?? true,
          speed: s.speed ?? 1,
        };
      });
      // Pass the skeleton to the state machine so it can sample the clips correctly
      const machine = new AnimationStateMachine(def.skeleton as Skeleton, {
        initial: def.initial,
        states,
        transitions: def.transitions,
        parameters: def.parameters,
      });
      this.animationMachines.set(e.id, machine);
      if (def.ik) {
        this.ikSpecs.set(e.id, def.ik);
      }
    }
    if (e.particleEffect) {
      const preset = PlaySession.PARTICLE_PRESETS[e.particleEffect.name];
      if (preset) {
        const emitter = new ParticleEmitter(preset);
        this.particleEmitters.set(e.id, emitter);
        // GPU particle system will be lazily initialized by the renderer with the proper WebGL context.
        // See PlaySession.ensureGpuParticleSystem() which is called from the renderer's drawParticles path.
      }
    }
    }

  /** Joins this entity's body to its target's body. Both must have bodies; missing ones are reported, not skipped. */
  addConstraintFor(world: World3D, e: PlayEntity): void {
    const c = e.constraint!;
    const a = this.bodies.get(e.id);
    const b = this.bodies.get(c.target);
    if (a === undefined) throw new Error(`constraint on \"${e.name}\" needs a body on the same entity`);
    if (b === undefined) throw new Error(`constraint on \"${e.name}\" targets entity ${c.target}, which has no body`);
    if (c.kind === 'hinge') {
      world.addConstraint({ kind: 'hinge', a, b, anchor: c.anchor, axis: c.axis, limits: c.limits });
    } else if (c.kind === 'distance') {
      world.addConstraint({ kind: 'distance', a, b, anchorA: c.anchorA, anchorB: c.anchorB, minDistance: c.minDistance, maxDistance: c.maxDistance });
    } else {
      throw new Error(`unknown constraint kind on \"${e.name}\"`);
    }
  }

  get active(): boolean { return this.worldRef !== null; }
  get grounded(): boolean { return this._grounded; }
  get world(): World3D | null { return this.worldRef; }
  get characterEntityId(): string | null { return this.characterId; }
  /**
   * True once the simulation has failed (a physics error was collected). The session keeps this
   * after stop(), so a caller can ask what happened to a session it just stopped.
   */
  get failed(): boolean { return this._failed; }
  /**
   * Runtime physics errors collected by the world, oldest first. While the world is alive this
   * reads it directly; after a failure the last known list is kept so it can still be reported.
   */
  get errors(): PhysicsError[] {
    const world = this.worldRef;
    if (world && typeof world.errors === 'function') return world.errors();
    return this.errorSnapshot;
  }
  /** Simulated poses for this frame, keyed by entity id. Static bodies are not included. */
  get overrides(): ReadonlyMap<string, PlayPose> { return this._overrides; }
  get bodyCount(): number { return this.bodies.size; }

  /**
   * Subscribes to gameplay events. Returns an unsubscribe function. Every listener is removed by
   * stop(), so a stopped session keeps no references to game code.
   */
  onEvent(listener: PlayEventListener): () => void {
    if (typeof listener !== 'function') throw new TypeError('onEvent expects a function');
    if (!this.worldRef) throw new Error('Play session is not active');
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private dispatch(): void {
    const world = this.worldRef;
    if (!world || this.listeners.size === 0) { if (world) world.drainEvents(); return; }
    for (const raw of world.drainEvents()) {
      let event: PlayEvent | null = null;
      if (raw.type === 'characterLanded' || raw.type === 'characterLeftGround') {
        const entityId = this.idByHandle.get(raw.character);
        if (entityId !== undefined) event = { type: raw.type, entityId };
      } else if (raw.type === 'characterContact') {
        const entityId = this.idByHandle.get(raw.character);
        if (entityId !== undefined) {
          event = { type: 'characterContact', entityId, otherId: raw.body !== undefined ? (this.idByHandle.get(raw.body) ?? null) : null };
        }
      } else if (raw.type === 'contactAdded') {
        event = {
          type: 'contactAdded',
          aId: raw.a !== undefined ? (this.idByHandle.get(raw.a) ?? null) : null,
          bId: raw.b !== undefined ? (this.idByHandle.get(raw.b) ?? null) : null,
        };
      }
      if (!event) continue;
      for (const l of [...this.listeners]) {
        try { l(event); } catch { this.listenerErrors++; }
      }
    }
  }

  /** Advances the simulation by `dt` seconds (clamped to MAX_STEP_SECONDS). */
  step(dt: number, input: PlayInput = {}): void {
    profiler.begin("play_session_step");
    const world = this.worldRef;
    if (!world) throw new Error('Play session is not active');
    const step = Math.min(MAX_STEP_SECONDS, Math.max(0, Number.isFinite(dt) ? dt : 0));
    const ctrl = this.controller;
    if (ctrl) {
      const dir = input.direction ?? [0, 0];
      ctrl.move(dir, this.moveSpeed);
      if (input.jump) ctrl.jump();
      // Turn to face the direction of travel; standing still keeps the last heading.
      if (Math.hypot(dir[0], dir[1]) > 1e-6) this.heading = Math.atan2(dir[0], dir[1]);
    }
    try {
      world.step(step);
    } catch (err) {
      // The world records the error and refuses to step again. Keep the collected list for the
      // report, flag the session as failed, and let the caller (the editor) stop Play cleanly.
      this._failed = true;
      try {
        this.errorSnapshot = typeof world.errors === 'function' ? world.errors() : [];
      } catch {
        this.errorSnapshot = [];
      }
      throw err;
    }
    this.dispatch();
    for (const [id, handle] of this.bodies) {
      if (this.motions.get(id) === 'static') continue;
      const pose = world.getPose(handle);
      this._overrides.set(id, { position: pose.position, rotation: pose.rotation, scale: this.scales.get(id) ?? [1, 1, 1] });
    }
    if (ctrl && this.characterId) {
      this._grounded = ctrl.isGrounded();
      this._overrides.set(this.characterId, {
        position: ctrl.getPosition(),
        rotation: [0, Math.sin(this.heading / 2), 0, Math.cos(this.heading / 2)],
        scale: this.scales.get(this.characterId) ?? [1, 1, 1],
      });
    }
    // Evaluate animation state machines for all animated entities. Parameters come from the
    // character controller (speed, grounded) and input (jump trigger). The state machine's output
    // (state name, phase, transition progress) is exposed via animationState() so the renderer can
    // map it to Ozz/glTF clips.
    if (this.animationMachines.size > 0) {
      const dir = input.direction ?? [0, 0];
      const speed = Math.hypot(dir[0], dir[1]) * this.moveSpeed;
      for (const [id, machine] of this.animationMachines) {
        // Jump is a trigger: set it once this step, the state machine consumes it.
        if (input.jump) machine.setTrigger("jump");
        machine.setParameter("speed", speed);
        machine.setParameter("grounded", this._grounded);
        const pose = machine.update(step);
        const snap = machine.snapshot();
        this.animationPoses.set(id, {
          state: snap.state,
          phase: snap.phase,
          transitionProgress: snap.transitionProgress,
        });
        // Generate bone palette for rendering: convert the pose to skin-joint matrices
        const entity = this.entities.get(id);
        if (entity?.animation?.skeleton) {
          const skeleton = entity.animation.skeleton as Skeleton;
          const palette = buildSkinPalette(skeleton, pose);
          // Flatten the Float32Array[] to a single flat Float32Array for the renderer
          const flatPalette = new Float32Array(palette.length * 16);
          for (let i = 0; i < palette.length; i++) {
            flatPalette.set(palette[i], i * 16);
          }
          this.bonePalettes.set(id, flatPalette);
        }
      }
    }
    // Update crowd navigation agents. Agents patrol between patrol points using navmesh pathfinding.
    if (this.crowdAgents.size > 0) {
      for (const [id, agent] of this.crowdAgents) {
        const entity = this.entities.get(id);
        if (!entity) continue;
        const crowd = entity.crowd;
        if (!crowd) continue;
        const state = agent.state;
        // If no destination and we have patrol points, start patrolling at the next point
        if (!state.destination && crowd.patrolPoints && crowd.patrolPoints.length > 0) {
          const idx = this.crowdPatrolIndex.get(id) ?? 0;
          const wp = crowd.patrolPoints[idx % crowd.patrolPoints.length];
          this.crowdPatrolIndex.set(id, (idx + 1) % crowd.patrolPoints.length);
          agent.setDestination([wp.x, state.position[1], wp.z]);
        }
        // Update the agent
        const newPos = agent.update(step);
        const dx = newPos[0] - state.position[0];
        const dz = newPos[2] - state.position[2];
        const rot: Quat = dx === 0 && dz === 0
          ? [0, 0, 0, 1]
          : [0, Math.sin(Math.atan2(dx, dz) / 2), 0, Math.cos(Math.atan2(dx, dz) / 2)];
        this._overrides.set(id, { position: [...newPos], rotation: rot, scale: this.scales.get(id) ?? [1, 1, 1] });
      }
    }
    // Update and emit particle effects for entities with particleEffect
    if (this.particleEmitters.size > 0) {
      // Update CPU emitters
      for (const [id, emitter] of this.particleEmitters) {
        const override = this._overrides.get(id);
        const pos = override ? override.position : this.entities.get(id)?.position ?? [0, 0, 0];
        emitter.update(step, pos);
        
        // Also emit to GPU particle system if available (time-based emission for all rates)
        if (this.gpuParticleSystem) {
          const entity = this.entities.get(id);
          if (entity?.particleEffect?.name) {
            const preset = PlaySession.PARTICLE_PRESETS[entity.particleEffect.name];
            if (preset) {
              // Time-based emission: accumulate fractional particles per frame
              // Use entity ID as the accumulator key, not effect name
              // This ensures separate entities with the same effect have independent emission state
              const emitterId = id;
              const particlesPerSecond = preset.rate;
              const particlesThisFrame = particlesPerSecond * step;
              
              // Get or create accumulator for this emitter
              let accumulator = this.gpuEmissionAccumulators.get(emitterId) ?? 0;
              accumulator += particlesThisFrame;
              const count = Math.floor(accumulator);
              accumulator -= count;
              this.gpuEmissionAccumulators.set(emitterId, accumulator);
              
              if (count > 0) {
                this.gpuParticleSystem.emit({
                  origin: pos,
                  count,
                  speed: preset.speed,
                  life: preset.lifetime,
                  size: [0.2, 0.5],
                });
              }
            }
          }
        }
      }
      
      // Update GPU particle system
      if (this.gpuParticleSystem) {
        this.gpuParticleSystem.update(step);
      }
    }
    profiler.end("play_session_step");
  }

  /** Requests a jump outside step(), for input that arrives between frames. */
  jump(): boolean {
    if (!this.controller) return false;
    return this.controller.jump();
  }

  /** Destroys the world and clears all state. Safe to call more than once. */
  stop(): void {
    if (this.worldRef) this.worldRef.destroy();
    this.worldRef = null;
    this.bodies = new Map();
    this.terrains = new Map();
    this.scales = new Map();
    this.controller = null;
    this.characterId = null;
    this._grounded = false;
    this._overrides = new Map();
    this.motions = new Map();
    this.animationMachines = new Map();
    this.animationPoses = new Map();
    this.ikSpecs = new Map();
    this.ikSolutions = new Map();
    this.crowdAgents = new Map();
    this.crowdPatrolIndex = new Map();
    this.entities = new Map();
    for (const nav of this.navMeshes.values()) nav.dispose();
    this.navMeshes = new Map();
    this.navRuntime = null;
    this.idByHandle = new Map();
    this.listeners.clear();
    this.heading = 0;
    
    // Dispose GPU particle system
    if (this.gpuParticleSystem) {
      this.gpuParticleSystem.dispose();
      this.gpuParticleSystem = null;
    }
    this.gpuEmissionAccumulators.clear();
    this.particleEmitters.clear();
  }

  /** Solves two-bone IK for an animated entity's limb using world-space joint positions supplied by
   *  the renderer (computed from the skeleton + entity transform). Uses the IK spec authored on the
   *  entity's animation component. Returns the solved mid/end joint positions, or undefined if the
   *  entity has no IK spec. */
  solveIK(entityId: string, rootWorldPos: Vec3, midWorldPos: Vec3, endWorldPos: Vec3): IKSolution | undefined {
    const spec = this.ikSpecs.get(entityId);
    if (!spec) return undefined;
    const sol = solveTwoBoneIK(rootWorldPos, midWorldPos, endWorldPos, spec.effectorTarget, spec.poleTarget);
    const solution: IKSolution = {
      entityId,
      upperJointIndex: spec.upperJointIndex,
      lowerJointIndex: spec.lowerJointIndex,
      endJointIndex: spec.endJointIndex,
      mid: sol.mid,
      end: sol.end,
      reachable: sol.reachable,
    };
    this.ikSolutions.set(entityId, solution);
    return solution;
  }

  /** Last solved IK solution for an entity, or undefined if none was solved this step. */
  ikSolution(entityId: string): IKSolution | undefined {
    return this.ikSolutions.get(entityId);
  }

  /** Last evaluated animation state for an animated entity: state name, clip phase (0..1), and crossfade progress. */
  animationState(entityId: string): { state: string; phase: number; transitionProgress: number } | undefined {
    return this.animationPoses.get(entityId);
  }

  /** Initializes the GPU particle system with the renderer's WebGL context. Called by the renderer on first draw. */
  ensureGpuParticleSystem(gl: WebGL2RenderingContext): void {
    if (this.gpuParticleSystem || this.particleEmitters.size === 0) return;
    // Pick the preset with the highest maxParticles to size the GPU buffers
    let maxParticles = 4096;
    for (const [id, emitter] of this.particleEmitters) {
      const entity = this.entities.get(id);
      if (entity?.particleEffect?.name) {
        const preset = PlaySession.PARTICLE_PRESETS[entity.particleEffect.name];
        if (preset && preset.maxParticles !== undefined && preset.maxParticles > maxParticles) maxParticles = preset.maxParticles;
      }
    }
    this.gpuParticleSystem = new GpuParticleSystem(gl, {
      maxParticles,
      emissionRate: 30,
      emissionSpeed: [0.5, 2],
      emissionLife: [0.5, 2.0],
      emissionSize: [0.2, 0.5],
      gravity: [0, -9.81, 0],
      forceCpu: false, // Try GPU path; system will auto-fallback if transform feedback unavailable
    });
    
    // Initialize GPU system with presets from particle emitters
    for (const [id, emitter] of this.particleEmitters) {
      const entity = this.entities.get(id);
      if (entity?.particleEffect?.name) {
        const preset = PlaySession.PARTICLE_PRESETS[entity.particleEffect.name];
        if (preset) {
          // Configure GPU system with preset parameters
          this.gpuParticleSystem.emit({
            origin: [0, 0, 0], // Will be updated per frame
            count: Math.floor(preset.rate / 60), // Particles per frame at 60fps
            speed: preset.speed,
            life: preset.lifetime,
            size: [0.2, 0.5], // Default size range
          });
        }
      }
    }
  }

  /** Renders all active particle effects using the GPU particle system. Call from the editor's frame loop. */
  renderParticles(renderer: { drawParticles: (particles: readonly any[], options?: { color?: [number, number, number, number]; pointScale?: number }) => number; gl?: WebGL2RenderingContext; frameCamera?: { viewProjection: Float32Array } }): number {
    if (this.particleEmitters.size === 0) return 0;
    let calls = 0;
    
    // Use GPU particle system if available
    if (this.gpuParticleSystem && renderer.gl && renderer.frameCamera) {
      // Delegate to GPU system's draw method
      return this.gpuParticleSystem.draw(renderer.gl, renderer.frameCamera.viewProjection, { pointScale: 36 });
    }
    
    // Fallback to CPU rendering
    for (const [_id, emitter] of this.particleEmitters) {
      if (emitter.particles.length > 0) {
        calls += renderer.drawParticles(emitter.particles, { pointScale: 36 });
      }
    }
    return calls;
  }

  /** Renders GPU-simulated particles directly. Called by renderer.drawPlaySessionParticles. */
  drawGpuParticles(gl: WebGL2RenderingContext, viewProjection: Float32Array): number {
    if (!this.gpuParticleSystem) return 0;
    return this.gpuParticleSystem.draw(gl, viewProjection, { pointScale: 36 });
  }

  /** Returns the flat bone palette (skin joints * 16 floats) for an entity, or undefined if none. */
  getBonePalette(entityId: string): Float32Array | undefined {
    return this.bonePalettes.get(entityId);
  }

  /** All animation state machines currently active in this session. */
  animationMachinesReadonly(): ReadonlyMap<string, AnimationStateMachine> {
    return this.animationMachines;
  }

  /** Finds the nearest walkable point on a navmesh entity within `halfExtents` of `center`.
   *  Returns the walkable point or null when nothing walkable is in range. */
  navmeshNearestPoint(entityId: string, center: Vec3, halfExtents: Vec3 = [2, 4, 2]): Vec3 | null {
    const nav = this.navMeshes.get(entityId);
    if (!nav) return null;
    const hit = nav.nearestPoint(center as [number, number, number], halfExtents as [number, number, number]);
    return hit ? [hit[0], hit[1], hit[2]] : null;
  }

  /** Finds the shortest walkable path on a navmesh entity from `start` to `end`.
   *  Returns { status, points } where status is 'ok', 'unreachable', or 'off-mesh'. */
  navmeshFindPath(entityId: string, start: Vec3, end: Vec3, maxPoints = 256):
    | { status: 'ok'; points: Vec3[] }
    | { status: 'unreachable' | 'off-mesh'; points: [] } {
    const nav = this.navMeshes.get(entityId);
    if (!nav) return { status: 'off-mesh', points: [] };
    const result = nav.findPath(start as [number, number, number], end as [number, number, number], maxPoints);
    if (result.status === 'ok') {
      return { status: 'ok', points: result.points.map((p) => [p[0], p[1], p[2]]) };
    }
    return { status: result.status, points: [] };
  }

  /** Returns the current navigation state of a crowd agent: position, velocity, destination, path, etc. */
  crowdAgentState(entityId: string): { position: Vec3; velocity: Vec3; destination: Vec3 | null; moving: boolean; path: Vec3[]; waypointIndex: number } | undefined {
    const agent = this.crowdAgents.get(entityId);
    if (!agent) return undefined;
    const s = agent.state;
    return {
      position: [...s.position],
      velocity: [...s.velocity],
      destination: s.destination ? [...s.destination] : null,
      moving: s.moving,
      path: s.path.map((p) => [...p]),
      waypointIndex: s.waypointIndex,
    };
  }

  /** Sets the destination of a crowd agent. Returns true if a path was found. */
  crowdAgentSetDestination(entityId: string, destination: Vec3): boolean {
    const agent = this.crowdAgents.get(entityId);
    if (!agent) return false;
    return agent.setDestination([destination[0], destination[1], destination[2]]);
  }

  // ---- Netfox snapshot application methods ----

  /** Applies an authoritative entity pose from a server snapshot (for rollback/interpolation). */
  applyEntityPose(entityId: string, pose: PlayPose): void {
    if (this._overrides.has(entityId)) {
      this._overrides.set(entityId, pose);
    }
  }

  /** Sets the grounded state for the character entity (for rollback/interpolation). */
  setGrounded(grounded: boolean): void {
    this._grounded = grounded;
  }

  /** Gets the grounded state of the character entity. */
  getGrounded(): boolean {
    return this._grounded;
  }

  /** Sets the destination of a crowd agent from a server snapshot (for rollback/interpolation). */
  setCrowdAgentDestination(entityId: string, destination: Vec3 | null): boolean {
    const agent = this.crowdAgents.get(entityId);
    if (!agent) return false;
    if (destination) {
      return agent.setDestination([destination[0], destination[1], destination[2]]);
    } else {
      agent.stop();
      return true;
    }
  }

  /** Gets the current animation state machine for an entity (for snapshot application). */
  getAnimationMachine(entityId: string): AnimationStateMachine | undefined {
    return this.animationMachines.get(entityId);
  }
}

type Motion = 'dynamic' | 'kinematic' | 'static';
