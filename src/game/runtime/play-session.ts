import type { Vec3, Quat, Handle, World3D, CharacterController, BodyDesc, PhysicsError } from '../../physics/world3d.js';
import { profiler } from '../../engine/profiler.js';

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
  position: Vec3;   // world space, at rest
  rotation: Quat;
  scale: Vec3;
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
  private controller: CharacterController | null = null;
  private characterId: string | null = null;
  private moveSpeed = 4;
  private _grounded = false;
  private _overrides = new Map<string, PlayPose>();
  private heading = 0;   // character yaw, radians; 0 faces +z
  private _failed = false;
  private errorSnapshot: PhysicsError[] = [];

  private constructor(world: World3D) {
    this.worldRef = world;
  }

  /** Builds the world and every entity's physics components. On failure the world is destroyed. */
  static async start(entities: PlayEntity[], options: PlayStartOptions): Promise<PlaySession> {
    const physics = entities.filter((e) => e.body || e.character);
    for (const e of physics) {
      if (e.hasParent) throw new Error(`"${e.name}" has a parent; physics entities must be at the root of the hierarchy`);
    }
    const characters = physics.filter((e) => e.character);
    if (characters.length > 1) throw new Error('a scene can have only one player character');

    const world = await options.createWorld({ gravity: options.gravity ?? [0, -9.81, 0] });
    const session = new PlaySession(world);
    try {
      for (const e of physics) session.addEntity(world, e);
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
    this.scales = new Map();
    this.controller = null;
    this.characterId = null;
    this._grounded = false;
    this._overrides = new Map();
    this.motions = new Map();
    this.idByHandle = new Map();
    this.listeners.clear();
    this.heading = 0;
  }
}

type Motion = 'dynamic' | 'kinematic' | 'static';
