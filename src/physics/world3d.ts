// 3D physics for Winter, built on Jolt (MIT) through the `jolt-physics` WASM build.
// `world3d.ts` is the single physics authority: it owns the Jolt interface, the rigid
// bodies, the character controllers and the fixed-timestep loop. The rest of the engine
// talks to this module through handles and plain arrays, never through Jolt objects
// (the `jolt`, `system` and `bi` fields are legacy escape hatches kept for existing callers).
// Jolt's embind classes are typed loosely here (`any`); the public API below is typed.
import Jolt from "jolt-physics";

// Object layers. Static and dynamic bodies keep their original values (0 and 1).
export const LAYER_STATIC = 0;      // level geometry, heightfields, kinematic bodies
export const LAYER_MOVING = 1;      // dynamic rigid bodies
export const LAYER_CHARACTER = 2;   // CharacterVirtual controllers (not rigid bodies)
export const LAYER_GHOST = 3;       // bodies that rigid bodies hit but characters pass through
const OBJECT_LAYERS = 4;
const BP_LAYERS = 2;                // broadphase 0 = non-moving, 1 = moving

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Handle = number;
export type Motion = "dynamic" | "kinematic" | "static";

export type ShapeDesc =
  | { shape: "box"; halfExtents: Vec3 }
  | { shape: "sphere"; radius: number }
  | { shape: "capsule"; halfHeight: number; radius: number };

export type BodyDesc = ShapeDesc & {
  motion?: Motion;
  dynamic?: boolean;
  position?: Vec3;
  rotation?: Quat;
  friction?: number;
  restitution?: number;
  mass?: number;
  /** Characters walk through this body; other rigid bodies still collide with it. */
  passThroughCharacters?: boolean;
};

export interface HeightFieldDesc {
  heights: ArrayLike<number>;
  sampleCount: number;
  cellSize?: number;
  position?: Vec3;
}

// Terrain definition as stored on a scene entity (see desktop-electron/backend/terrain.cjs and
// src/ai/scene-tools.ts). One canonical builder turns this into the heightfield a Jolt world uses,
// so the editor authoring path and the PlaySession physics path agree exactly.
export interface TerrainDef {
  size: [number, number];      // [width, depth] in metres
  resolution: number;          // samples per side (2..256)
  height: number;              // max height in metres
  seed?: number;               // noise seed
  edits?: Array<{
    type: "raise" | "smooth" | "flatten" | "paint";
    x: number; z: number; radius: number; amount?: number; material?: number;
  }>;
}

const MATERIALS = 4;
const EDIT_TYPES = ["raise", "smooth", "flatten", "paint"];

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const fail = (msg: string) => { throw new Error(msg); };

// Integer hash to [0, 1). Same inputs always give the same value.
function hash(seed: number, x: number, z: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise in [0, 1].
function noise(seed: number, x: number, z: number): number {
  const x0 = Math.floor(x), z0 = Math.floor(z);
  const tx = x - x0, tz = z - z0;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hash(seed, x0, z0), b = hash(seed, x0 + 1, z0);
  const c = hash(seed, x0, z0 + 1), d = hash(seed + 1, x0 + 1, z0 + 1);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz;
}

// Checks a terrain definition.
function checkDef(def: TerrainDef): TerrainDef {
  if (!def || typeof def !== "object") fail("terrain must be an object");
  if (!Array.isArray(def.size) || def.size.length !== 2 || !def.size.every((v) => isNum(v) && v > 0 && v <= 2000)) fail("terrain size must be two numbers between 0 and 2000 metres");
  if (!Number.isInteger(def.resolution) || def.resolution < 2 || def.resolution > 256) fail(`terrain resolution must be a whole number from 2 to 256`);
  if (!isNum(def.height) || def.height < 0 || def.height > 500) fail("terrain height must be between 0 and 500 metres");
  if (def.seed !== undefined && (!Number.isInteger(def.seed) || def.seed < 0)) fail("terrain seed must be a whole number, zero or more");
  return def;
}

// Checks one edit against the terrain it applies to.
function checkEdit(def: TerrainDef, edit: any): any {
  if (!edit || typeof edit !== "object") fail("an edit must be an object");
  if (!EDIT_TYPES.includes(edit.type)) fail(`edit type must be one of ${EDIT_TYPES.join(", ")}`);
  const [sx, sz] = def.size;
  if (!isNum(edit.x) || edit.x < 0 || edit.x > sx) fail("edit x must be inside the terrain");
  if (!isNum(edit.z) || edit.z < 0 || edit.z > sz) fail("edit z must be inside the terrain");
  const maxRadius = Math.max(sx, sz) / 2;
  if (!isNum(edit.radius) || edit.radius <= 0 || edit.radius > maxRadius) fail(`edit radius must be above 0 and at most ${maxRadius} metres`);
  if (edit.type === "raise" || edit.type === "flatten") {
    if (!isNum(edit.amount) || Math.abs(edit.amount) > def.height) fail("edit amount must be within the terrain height");
  }
  if (edit.type === "paint") {
    if (!Number.isInteger(edit.material) || edit.material < 0 || edit.material >= MATERIALS) fail(`material must be a whole number from 0 to ${MATERIALS - 1}`);
  }
  return edit;
}

// Builds the heightfield description for a terrain definition. Heights are row-major
// (index = z * sampleCount + x), in metres, with every stored edit applied in order. The grid is
// centred on x/z = 0; the caller places it via `position`. This is the single source of truth for
// turning a scene terrain definition into a Jolt heightfield collider, used by PlaySession so the
// runtime collider matches the authored terrain exactly.
export function buildTerrainHeightField(def: TerrainDef): HeightFieldDesc {
  checkDef(def);
  const n = def.resolution;
  const seed = def.seed ?? 0;
  const heights = new Float32Array(n * n);
  const scale = 3 / (n - 1);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    heights[j * n + i] = def.height * (0.6 * noise(seed, i * scale, j * scale) + 0.4 * noise(seed + 7, i * scale * 2.1, j * scale * 2.1));
  }
  const cell = (i: number) => (i / (n - 1)) * def.size[0];
  const cellZ = (j: number) => (j / (n - 1)) * def.size[1];
  for (const edit of def.edits ?? []) {
    const { type, x, z, radius, amount = 0 } = checkEdit(def, edit);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const dx = cell(i) - x, dz = cellZ(j) - z;
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const w = 1 - d / radius;
      const k = j * n + i;
      if (type === "raise") heights[k] = Math.min(def.height, Math.max(0, heights[k] + amount * w));
      else if (type === "flatten") heights[k] = heights[k] + (amount - heights[k]) * w;
      else if (type === "smooth") {
        let sum = 0, cnt = 0;
        for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) {
          const ii = i + oi, jj = j + oj;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
          sum += heights[jj * n + ii]; cnt++;
        }
        heights[k] = heights[k] + (sum / cnt - heights[k]) * w;
      }
      // paint only changes materials, not heights, so the heightfield is unaffected.
    }
  }
  const cellSize = (def.size[0] > 0 && n > 1) ? def.size[0] / (n - 1) : 1;
  return { heights, sampleCount: n, cellSize, position: [0, 0, 0] };
}

export interface RayHit {
  handle: Handle | undefined;
  distance: number;
  point: Vec3;
}

/** A rigid-body contact. `a` and `b` are body handles; undefined for a body this world does not own. */
export interface ContactEvent {
  type: "contactAdded";
  a: Handle | undefined;
  b: Handle | undefined;
}

/** A character controller changed ground state. Emitted once per transition, never repeated. */
export interface CharacterEvent {
  type: "characterLanded" | "characterLeftGround";
  character: Handle;
}

/** A character started touching a rigid body (floor, wall, platform, pushable box). Once per contact start. */
export interface CharacterContactEvent {
  type: "characterContact";
  character: Handle;
  body: Handle | undefined;
}

export type WorldEvent = ContactEvent | CharacterEvent | CharacterContactEvent;

/** Events the game must not lose: a missed landing or takeoff leaves gameplay state wrong. */
const CRITICAL_EVENT_TYPES: ReadonlySet<WorldEvent["type"]> = new Set(["characterLanded", "characterLeftGround"]);

export interface EventQueueStats { queued: number; dropped: number; droppedCritical: number }

/**
 * One collected runtime physics error. The simulation loop records what it cannot recover from
 * instead of letting a WASM fault escape as an unhandled exception: the world then refuses to step
 * again (a failed Jolt step leaves the heap in an unknown state), and the editor or game can read
 * the list, show it to the user and stop the session cleanly.
 */
export interface PhysicsError {
  /** ISO timestamp when the error was recorded. */
  at: string;
  /** Fixed simulation step the error came from (steps run since the world was created). */
  step: number;
  /** What was running when it happened, e.g. "step". */
  phase: string;
  message: string;
  stack?: string;
}

/**
 * Bounded error log, oldest entries dropped first. Exported so the policy can be tested on its own
 * (test/physics-error-collection.test.js); the world keeps one instance.
 */
export function createPhysicsErrorLog(max = 50) {
  if (!Number.isInteger(max) || max < 1) throw new RangeError("max must be an integer >= 1");
  let items: PhysicsError[] = [];
  return {
    record(err: unknown, step: number, phase: string): PhysicsError {
      const entry: PhysicsError = {
        at: new Date().toISOString(),
        step,
        phase,
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      };
      items.push(entry);
      if (items.length > max) items = items.slice(items.length - max);
      return { ...entry }; // callers get a copy; the log is never mutated from outside
    },
    list(): PhysicsError[] {
      return items.map((e) => ({ ...e }));
    },
    clear(): void {
      items = [];
    },
    count(): number {
      return items.length;
    },
  };
}

/**
 * Bounded event queue. Holds at most `max` events between drains.
 * Overflow policy:
 *  - An ordinary event (contact start, character contact) that arrives on a full queue is dropped.
 *  - A critical event (landed, left ground) is always kept: it evicts the oldest ordinary event if
 *    one is queued, otherwise the oldest event. Only a queue full of critical events can lose one.
 * Every drop is counted in `dropped`; losses of critical events are also counted in `droppedCritical`.
 */
export function createEventQueue(max: number) {
  if (!Number.isInteger(max) || max < 1) throw new RangeError("maxEvents must be an integer >= 1");
  let items: WorldEvent[] = [];
  let dropped = 0;
  let droppedCritical = 0;
  const isCritical = (e: WorldEvent) => CRITICAL_EVENT_TYPES.has(e.type);
  return {
    push(e: WorldEvent): void {
      if (items.length < max) { items.push(e); return; }
      if (!isCritical(e)) { dropped++; return; }
      const ordinary = items.findIndex(x => !isCritical(x));
      const at = ordinary >= 0 ? ordinary : 0;
      if (isCritical(items[at]!)) droppedCritical++;
      dropped++;
      items.splice(at, 1);
      items.push(e);
    },
    drain(): WorldEvent[] { const out = items; items = []; return out; },
    clear(): void { items = []; },
    stats: (): EventQueueStats => ({ queued: items.length, dropped, droppedCritical }),
  };
}

/** Debug view of one character controller. `segments` are world-space polylines of its capsule. */
export interface CharacterDebug {
  handle: Handle;
  center: Vec3;
  radius: number;
  halfHeight: number;
  grounded: boolean;
  velocity: Vec3;
  segments: Vec3[][];
}

export interface CharacterControllerOptions {
  position?: Vec3;
  rotation?: Quat;
  radius?: number;          // capsule radius, metres (> 0)
  halfHeight?: number;      // capsule half height of the cylinder part, metres (>= 0)
  mass?: number;            // kg (> 0); used when the controller pushes dynamic bodies
  maxSlopeDegrees?: number; // walkable slope limit, (0, 90)
  stepHeight?: number;      // tallest step the controller climbs, metres (>= 0)
  snapDistance?: number;    // how far it sticks to the floor going down, metres (>= 0)
  jumpSpeed?: number;       // upward speed when jumping, m/s (> 0)
  gravity?: Vec3;           // per-controller gravity; defaults to the world gravity
  /**
   * When true, the controller shoves dynamic rigid bodies it walks into (it gives them its
   * horizontal velocity while they touch it). Default false: a rigid body is then an obstacle.
   */
  pushDynamicBodies?: boolean;
}

/**
 * Plain-data snapshot of one controller: JSON-serialisable, versioned, and free of Jolt objects.
 * Restoring a snapshot puts the controller back at the same place and speed; it does not carry
 * the internal contact cache, which the physics step rebuilds on its own.
 */
export interface CharacterSnapshot {
  version: 1;
  position: Vec3;
  rotation: Quat;
  velocity: Vec3;
  gravity: Vec3;
  enabled: boolean;
}

export interface CharacterController {
  /** Captures position, rotation, velocity, gravity and enabled state as plain data. */
  saveState(): CharacterSnapshot;
  /** Restores a snapshot from saveState (or from JSON). Invalid data is rejected, nothing is changed. */
  restoreState(snapshot: CharacterSnapshot): void;
  readonly handle: Handle;
  /** Horizontal move direction [x, z] (normalised internally) at `speed` m/s. Vertical velocity is kept. */
  move(direction: [number, number], speed: number): void;
  /** Jump if grounded. Returns true when a jump started. */
  jump(): boolean;
  setVelocity(v: Vec3): void;
  getVelocity(): Vec3;
  setGravity(g: Vec3): void;
  setGroundSnap(distance: number): void;
  isGrounded(): boolean;
  getPosition(): Vec3;
  setPosition(p: Vec3): void;
  getRotation(): Quat;
  setRotation(q: Quat): void;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  isDisposed(): boolean;
  dispose(): void;
}

// Legacy names kept for existing callers (third-person demo, game tests).
export type CharacterOptions = CharacterControllerOptions;
export interface MoveOptions {
  direction?: [number, number];
  speed?: number;
  jump?: boolean;
}
export interface CharacterState {
  position: Vec3;
  velocity: Vec3;
  feetY: number;
  grounded: boolean;
}

export interface WorldMemoryStats {
  /** Size of the WASM heap in bytes. It only grows; use it to watch for leaks over many cycles. */
  wasmHeapBytes: number;
  bodies: number;
  controllers: number;
}

/**
 * Constraints join two live rigid bodies. Anchors and axes are in world space at creation time.
 * hinge: rotation about one axis (e.g. a door or a pendulum). limits are radians, [min, max].
 * distance: keeps two anchor points between minDistance and maxDistance. Omitted limits keep the
 * distance at creation time (Jolt's default).
 */
export interface BodyDebug {
  handle: Handle;
  position: Vec3;
  rotation: Quat;
  linearVelocity: Vec3;
  active: boolean;
}

export type ConstraintDesc =
  | { kind: "hinge"; a: Handle; b: Handle; anchor: Vec3; axis: Vec3; normal?: Vec3; limits?: [number, number] }
  | { kind: "distance"; a: Handle; b: Handle; anchorA: Vec3; anchorB: Vec3; minDistance?: number; maxDistance?: number };

/** Read-only debug view of one live constraint: the two body handles it joins and its parameters. */
export interface ConstraintDebug {
  handle: Handle;
  kind: "hinge" | "distance";
  a: Handle;
  b: Handle;
  anchor?: Vec3;
  axis?: Vec3;
  limits?: [number, number] | null;
  anchorA?: Vec3;
  anchorB?: Vec3;
  minDistance?: number | null;
  maxDistance?: number | null;
}

export interface World3D {
  readonly fixedTimestep: number;
  addBody(desc: BodyDesc): Handle;
  removeBody(handle: Handle): void;
  getPose(handle: Handle): { position: Vec3; rotation: Quat };
  /** Read-only debug view of every rigid body: pose, velocity and whether Jolt considers it active. */
  debugBodies(): BodyDebug[];
  setPose(handle: Handle, position: Vec3, rotation?: Quat): void;
  setLinearVelocity(handle: Handle, v: Vec3): void;
  raycast(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null;
  /** Advances by `dt` seconds in fixed steps. Returns the number of fixed steps run. */
  step(dt: number, substeps?: number): number;
  drainEvents(): WorldEvent[];
  /** Queue counters: events waiting, events dropped by overflow, and critical events among the drops. */
  eventStats(): EventQueueStats;
  destroy(): void;
  /** Rigid bodies plus character controllers. */
  bodyCount(): number;
  memoryStats(): WorldMemoryStats;
  createCharacterController(opts?: CharacterControllerOptions): CharacterController;
  addCharacter(opts?: CharacterControllerOptions): Handle;
  moveCharacter(handle: Handle, opts?: MoveOptions): void;
  characterState(handle: Handle): CharacterState;
  /** Debug geometry for one controller: its capsule as line segments, plus its state. */
  debugCharacter(handle: Handle): CharacterDebug;
  /** Debug geometry for every live controller. */
  debugCharacters(): CharacterDebug[];
  addHeightField(desc: HeightFieldDesc): Handle;
  addConstraint(desc: ConstraintDesc): Handle;
  removeConstraint(handle: Handle): void;
  constraintCount(): number;
  /** Debug view of every live constraint: handles, kind and parameters. */
  debugConstraints(): ConstraintDebug[];
  /** Runtime errors collected from the simulation loop, oldest first, bounded (default 50). */
  errors(): PhysicsError[];
  /** True once a simulation step has failed. The world then refuses to step again. */
  failed(): boolean;
  /** Clears the collected error list. The world stays stopped: a failed WASM step is never retried. */
  clearErrors(): void;
  /** Rebase all physics bodies by the given world-space delta. Used when the origin is rebased so
   *  physics coordinates stay numerically stable far from (0,0,0). */
  rebaseOrigin(delta: Vec3): void;
}

const DEFAULT_FIXED_TIMESTEP = 1 / 60;
const MAX_FIXED_STEPS_PER_CALL = 120;  // 2 s of simulation at 60 Hz; a longer frame drops the backlog
const STEP_EPSILON = 1e-9;
const DEG = Math.PI / 180;

function isFiniteVec(v: unknown, n: number): v is number[] {
  return Array.isArray(v) && v.length === n && v.every(x => typeof x === "number" && Number.isFinite(x));
}
function requireVec(name: string, v: unknown, n: number): void {
  if (!isFiniteVec(v, n)) throw new RangeError(`${name} must be an array of ${n} finite numbers`);
}
function requirePositive(name: string, v: unknown): void {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new RangeError(`${name} must be a finite number > 0, got ${String(v)}`);
}
function requireNonNegative(name: string, v: unknown): void {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new RangeError(`${name} must be a finite number >= 0, got ${String(v)}`);
}

export async function createWorld3D({
  gravity = [0, -9.81, 0] as Vec3,
  maxBodies = 4096,
  maxEvents = 1024,
  fixedTimestep = DEFAULT_FIXED_TIMESTEP,
} = {}): Promise<World3D> {
  const queue = createEventQueue(maxEvents);
  // Runtime error collection. A failed simulation step is recorded here; the world then refuses to
  // step again, because a Jolt WASM fault leaves the heap in an unknown state and retrying corrupts
  // further. Readers (editor, game) show errors() and stop the session.
  const errorLog = createPhysicsErrorLog();
  let stepFailed: PhysicsError | null = null;
  requireVec("gravity", gravity, 3);
  requirePositive("fixedTimestep", fixedTimestep);
  const FIXED = fixedTimestep;
  const jolt: any = await (Jolt as any)();

  // Collision matrix. Everything is set explicitly so no pair depends on a library default.
  //   static   : collides with moving and characters
  //   moving   : collides with static, moving, characters and ghosts
  //   character: collides with static, moving and other characters, not ghosts
  //   ghost    : collides with moving bodies only
  const enabledPairs: [number, number][] = [
    [LAYER_STATIC, LAYER_MOVING],
    [LAYER_STATIC, LAYER_CHARACTER],
    [LAYER_MOVING, LAYER_MOVING],
    [LAYER_MOVING, LAYER_CHARACTER],
    [LAYER_MOVING, LAYER_GHOST],
    [LAYER_CHARACTER, LAYER_CHARACTER],
  ];
  const pairFilter = new jolt.ObjectLayerPairFilterTable(OBJECT_LAYERS);
  for (let a = 0; a < OBJECT_LAYERS; a++) {
    for (let b = 0; b < OBJECT_LAYERS; b++) {
      const on = enabledPairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
      if (on) pairFilter.EnableCollision(a, b); else pairFilter.DisableCollision(a, b);
    }
  }

  const bpOf = (layer: number) => (layer === LAYER_MOVING || layer === LAYER_CHARACTER ? 1 : 0);
  const bpLayers = new jolt.BroadPhaseLayerInterfaceTable(OBJECT_LAYERS, BP_LAYERS);
  for (let l = 0; l < OBJECT_LAYERS; l++) bpLayers.MapObjectToBroadPhaseLayer(l, new jolt.BroadPhaseLayer(bpOf(l)));
  const objVsBp = new jolt.ObjectVsBroadPhaseLayerFilterTable(bpLayers, BP_LAYERS, pairFilter, OBJECT_LAYERS);

  const settings = new jolt.JoltSettings();
  settings.mMaxBodies = maxBodies;
  settings.mMaxBodyPairs = 65536;
  settings.mMaxContactConstraints = 10240;
  settings.mBroadPhaseLayerInterface = bpLayers;
  settings.mObjectVsBroadPhaseLayerFilter = objVsBp;
  settings.mObjectLayerPairFilter = pairFilter;
  const ji = new jolt.JoltInterface(settings);
  jolt.destroy(settings);

  const system = ji.GetPhysicsSystem();
  system.SetGravity(new jolt.Vec3(...gravity));
  const bi = system.GetBodyInterface();
  const tempAllocator = ji.GetTempAllocator();

  // Collision events for rigid bodies: Jolt calls these during Step; we queue them for the game.
  const listener = new jolt.ContactListenerJS();
  listener.OnContactValidate = () => jolt.ValidateResult_AcceptAllContactsForThisBodyPair;
  listener.OnContactPersisted = () => {};
  listener.OnContactRemoved = () => {};
  listener.OnContactAdded = (b1: number, b2: number) => {
    queue.push({ type: "contactAdded", a: byPointer.get(b1), b: byPointer.get(b2) });
  };
  system.SetContactListener(listener);

  // Shared filters for character queries. Each character queries with its own layer.
  const charBpFilter = new jolt.DefaultBroadPhaseLayerFilter(objVsBp, LAYER_CHARACTER);
  const charObjFilter = new jolt.DefaultObjectLayerFilter(pairFilter, LAYER_CHARACTER);
  const charBodyFilter = new jolt.BodyFilter();
  const charShapeFilter = new jolt.ShapeFilter();
  const charVsChar = new jolt.CharacterVsCharacterCollisionSimple();

  const bodies = new Map<Handle, any>();      // handle -> Jolt body
  const byJoltId = new Map<number, Handle>(); // Jolt body index -> handle
  // Contact callbacks identify bodies by their native pointer. That pointer stays inside this
  // module: it is mapped to a handle before anything reaches the public API.
  const byPointer = new Map<number, Handle>();
  let pointerKey: string | undefined;
  let nextHandle = 1;

  function pointerOf(body: any): number {
    if (pointerKey === undefined) {
      const keys = Object.keys(body);
      if (keys.length !== 1 || typeof body[keys[0]] !== "number") {
        throw new Error("unsupported jolt-physics binding: body pointer not found; contact handles unavailable");
      }
      pointerKey = keys[0];
    }
    return body[pointerKey];
  }

  function makeShape(desc: ShapeDesc): any {
    switch (desc.shape) {
      case "box": return new jolt.BoxShapeSettings(new jolt.Vec3(...desc.halfExtents)).Create().Get();
      case "sphere": return new jolt.SphereShapeSettings(desc.radius).Create().Get();
      case "capsule": return new jolt.CapsuleShapeSettings(desc.halfHeight, desc.radius).Create().Get();
      default: throw new Error(`Unknown collider shape "${(desc as any).shape}"`);
    }
  }

  function register(body: any): Handle {
    const handle = nextHandle++;
    bodies.set(handle, body);
    byJoltId.set(body.GetID().GetIndex(), handle);
    byPointer.set(pointerOf(body), handle);
    return handle;
  }

  // Enforce the body limit before any Jolt or JS allocation. Rigid bodies and
  // character controllers share one budget, matching bodyCount().
  function assertCapacity(): void {
    if (bodies.size + controllers.size >= maxBodies) {
      throw new RangeError(`physics body limit reached (${maxBodies}); remove a body or character before adding another`);
    }
  }

  function addBody(desc: BodyDesc): Handle {
    assertAlive();
    assertCapacity();
    const motion: Motion = desc.motion ?? (desc.dynamic === false ? "static" : "dynamic");
    const layer = desc.passThroughCharacters ? LAYER_GHOST
      : motion === "dynamic" ? LAYER_MOVING : LAYER_STATIC;
    const motionType = motion === "dynamic" ? jolt.EMotionType_Dynamic
      : motion === "kinematic" ? jolt.EMotionType_Kinematic : jolt.EMotionType_Static;
    const creation = new jolt.BodyCreationSettings(
      makeShape(desc),
      new jolt.RVec3(...(desc.position ?? [0, 0, 0])),
      new jolt.Quat(...(desc.rotation ?? [0, 0, 0, 1])),
      motionType,
      layer,
    );
    if (desc.friction !== undefined) creation.mFriction = desc.friction;
    if (desc.restitution !== undefined) creation.mRestitution = desc.restitution;
    if (desc.mass !== undefined && motion === "dynamic") {
      creation.mOverrideMassProperties = jolt.EOverrideMassProperties_CalculateInertia;
      creation.mMassPropertiesOverride.mMass = desc.mass;
    }
    const body = bi.CreateBody(creation);
    jolt.destroy(creation);
    bi.AddBody(body.GetID(), motion === "dynamic" ? jolt.EActivation_Activate : jolt.EActivation_DontActivate);
    return register(body);
  }

  // Static terrain collider from a square height grid (Jolt needs square sample counts).
  // heights: row-major, index = z * sampleCount + x. cellSize: metres per cell.
  // The grid is centred on `position` in x and z, so it lines up with the rendered terrain.
  function addHeightField({ heights, sampleCount, cellSize = 1, position = [0, 0, 0] }: HeightFieldDesc): Handle {
    assertAlive();
    if (!Number.isInteger(sampleCount) || sampleCount < 4) {
      throw new RangeError(`heightfield sampleCount must be an integer >= 4, got ${sampleCount}`);
    }
    if (heights.length !== sampleCount * sampleCount) {
      throw new RangeError(`heightfield needs ${sampleCount * sampleCount} samples, got ${heights.length}`);
    }
    if (!(cellSize > 0)) throw new RangeError("heightfield cellSize must be > 0");
    const hf = new jolt.HeightFieldShapeSettings();
    hf.mSampleCount = sampleCount;
    hf.mOffset = new jolt.Vec3(0, 0, 0);
    hf.mScale = new jolt.Vec3(cellSize, 1, cellSize);
    for (let i = 0; i < heights.length; i++) hf.mHeightSamples.push_back(heights[i]);
    const result = hf.Create();
    if (result.HasError()) {
      const msg = result.GetError().c_str();
      jolt.destroy(hf);
      throw new Error(`heightfield rejected by Jolt: ${msg}`);
    }
    const shape = result.Get();
    jolt.destroy(hf);
    const half = ((sampleCount - 1) * cellSize) / 2;
    const creation = new jolt.BodyCreationSettings(
      shape,
      new jolt.RVec3(position[0] - half, position[1], position[2] - half),
      new jolt.Quat(0, 0, 0, 1),
      jolt.EMotionType_Static,
      LAYER_STATIC,
    );
    const body = bi.CreateBody(creation);
    jolt.destroy(creation);
    bi.AddBody(body.GetID(), jolt.EActivation_DontActivate);
    return register(body);
  }

  function removeBody(handle: Handle): void {
    const body = bodies.get(handle);
    if (!body) return;
    removeConstraintsOf(handle);
    bi.RemoveBody(body.GetID());
    bi.DestroyBody(body.GetID());
    bodies.delete(handle);
    byJoltId.delete(body.GetID().GetIndex());
    byPointer.delete(pointerOf(body));
  }

  function getPose(handle: Handle) {
    const body = bodies.get(handle)!;
    const p = bi.GetPosition(body.GetID());
    const r = bi.GetRotation(body.GetID());
    return { position: [p.GetX(), p.GetY(), p.GetZ()] as Vec3, rotation: [r.GetX(), r.GetY(), r.GetZ(), r.GetW()] as Quat };
  }

  function debugBodies(): BodyDebug[] {
    const out: BodyDebug[] = [];
    for (const [handle, body] of bodies) {
      const id = body.GetID();
      const p = bi.GetPosition(id);
      const r = bi.GetRotation(id);
      out.push({
        handle,
        position: [p.GetX(), p.GetY(), p.GetZ()] as Vec3,
        rotation: [r.GetX(), r.GetY(), r.GetZ(), r.GetW()] as Quat,
        linearVelocity: readVec(bi.GetLinearVelocity(id)),
        active: bi.IsActive(id) === true,
      });
    }
    return out;
  }

  function setPose(handle: Handle, position: Vec3, rotation: Quat = [0, 0, 0, 1]): void {
    const body = bodies.get(handle)!;
    bi.SetPositionAndRotation(body.GetID(), new jolt.RVec3(...position), new jolt.Quat(...rotation), jolt.EActivation_Activate);
  }

  function setLinearVelocity(handle: Handle, v: Vec3): void {
    bi.SetLinearVelocity(bodies.get(handle)!.GetID(), new jolt.Vec3(...v));
  }

  // Raycast: returns { handle, distance, point } for the closest hit, or null.
  // Queries from the moving layer, so it hits static, moving and ghost bodies. Character
  // controllers are not bodies and are not hit.
  function raycast(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null {
    const ray = new jolt.RRayCast(
      new jolt.RVec3(...origin),
      new jolt.Vec3(direction[0] * maxDistance, direction[1] * maxDistance, direction[2] * maxDistance),
    );
    // NarrowPhaseQuery.CastRay only exists in the 7-argument form (settings, collector,
    // filters). The 2-argument form belongs to TransformedShape and crashes here.
    const settings = new jolt.RayCastSettings();
    const collector = new jolt.CastRayClosestHitCollisionCollector();
    system.GetNarrowPhaseQuery().CastRay(
      ray, settings, collector,
      new jolt.DefaultBroadPhaseLayerFilter(objVsBp, LAYER_MOVING),
      new jolt.DefaultObjectLayerFilter(pairFilter, LAYER_MOVING),
      new jolt.BodyFilter(),
      new jolt.ShapeFilter(),
    );
    if (!collector.HadHit()) return null;
    const hit = collector.mHit;
    const handle = byJoltId.get(hit.mBodyID.GetIndex());
    const fraction: number = hit.mFraction;
    const point: Vec3 = [
      origin[0] + direction[0] * maxDistance * fraction,
      origin[1] + direction[1] * maxDistance * fraction,
      origin[2] + direction[2] * maxDistance * fraction,
    ];
    return { handle, distance: fraction * maxDistance, point };
  }

  // ---- Character controllers (Jolt CharacterVirtual) -------------------------------------

  interface ControllerRecord {
    handle: Handle;
    cv: any;                 // Jolt CharacterVirtual
    extSettings: any;        // Jolt ExtendedUpdateSettings (step-up and ground snap)
    gravity: Vec3;           // m/s^2, applied by the controller each fixed step
    gravityVec: any;         // Jolt Vec3 passed to ExtendedUpdate, rebuilt by setGravity
    halfHeight: number;
    radius: number;
    jumpSpeed: number;
    enabled: boolean;
    disposed: boolean;
    wasGrounded?: boolean;   // last known ground state, for transition events; undefined before the first step
    touching: Set<number>;   // Jolt body indices the controller touched on the previous step
    pushDynamicBodies: boolean;
  }
  const controllers = new Map<Handle, ControllerRecord>();

  // Reads the components of a Vec3/RVec3 returned by a CharacterVirtual getter. The wrapper is
  // NOT destroyed: calling jolt.destroy on these returned values corrupts WASM memory (measured:
  // "memory access out of bounds" after GetPosition on a character that had moved into a wall).
  function readVec(v: any): Vec3 {
    return [v.GetX(), v.GetY(), v.GetZ()];
  }

  function setExtSettings(rec: ControllerRecord, stepHeight: number, snap: number): void {
    const up = new jolt.Vec3(0, stepHeight, 0);
    const down = new jolt.Vec3(0, -snap, 0);
    const zero = new jolt.Vec3(0, 0, 0);
    rec.extSettings.mWalkStairsStepUp = up;
    rec.extSettings.mStickToFloorStepDown = down;
    rec.extSettings.mWalkStairsStepDownExtra = zero;
    jolt.destroy(up); jolt.destroy(down); jolt.destroy(zero);
  }

  function createCharacterController(opts: CharacterControllerOptions = {}): CharacterController {
    assertAlive();
    assertCapacity();
    const {
      position = [0, 1, 0], rotation = [0, 0, 0, 1], radius = 0.3, halfHeight = 0.6, mass = 70,
      maxSlopeDegrees = 45, stepHeight = 0.3, snapDistance = 0.3, jumpSpeed = 5, gravity: g,
      pushDynamicBodies = false,
    } = opts;
    if (typeof pushDynamicBodies !== "boolean") throw new TypeError("pushDynamicBodies must be a boolean");
    requireVec("position", position, 3);
    requireVec("rotation", rotation, 4);
    const qlen = Math.hypot(...rotation);
    if (Math.abs(qlen - 1) > 1e-4) throw new RangeError(`rotation must be a unit quaternion, length ${qlen}`);
    requirePositive("radius", radius);
    requireNonNegative("halfHeight", halfHeight);
    requirePositive("mass", mass);
    if (typeof maxSlopeDegrees !== "number" || !(maxSlopeDegrees > 0 && maxSlopeDegrees < 90)) {
      throw new RangeError(`maxSlopeDegrees must be in (0, 90), got ${String(maxSlopeDegrees)}`);
    }
    requireNonNegative("stepHeight", stepHeight);
    requireNonNegative("snapDistance", snapDistance);
    requirePositive("jumpSpeed", jumpSpeed);
    const gravityArr: Vec3 = g ?? [...gravity] as Vec3;
    requireVec("gravity", gravityArr, 3);

    const shapeResult = new jolt.CapsuleShapeSettings(halfHeight, radius).Create();
    const shape = shapeResult.Get();
    const cs = new jolt.CharacterVirtualSettings();
    cs.mShape = shape;
    cs.mMaxSlopeAngle = maxSlopeDegrees * DEG;   // Jolt takes radians
    cs.mMass = mass;
    const up = new jolt.Vec3(0, 1, 0);
    cs.mUp = up;
    const rpos = new jolt.RVec3(...position);
    const rrot = new jolt.Quat(...rotation);
    const cv = new jolt.CharacterVirtual(cs, rpos, rrot, system);
    jolt.destroy(rrot); jolt.destroy(rpos); jolt.destroy(up);
    jolt.destroy(cs);
    jolt.destroy(shapeResult);
    cv.SetCharacterVsCharacterCollision(charVsChar);
    charVsChar.Add(cv);

    const extSettings = new jolt.ExtendedUpdateSettings();
    extSettings.mWalkStairsMinStepForward = 0.02;
    extSettings.mWalkStairsStepForwardTest = 0.15;
    extSettings.mWalkStairsCosAngleForwardContact = Math.cos(75 * DEG);

    const handle = nextHandle++;
    const rec: ControllerRecord = {
      handle, cv, extSettings, gravity: gravityArr, gravityVec: new jolt.Vec3(...gravityArr),
      halfHeight, radius, jumpSpeed, enabled: true, disposed: false, wasGrounded: undefined, touching: new Set(), pushDynamicBodies,
    };
    setExtSettings(rec, stepHeight, snapDistance);
    controllers.set(handle, rec);
    return makeController(rec);
  }

  function live(rec: ControllerRecord): ControllerRecord {
    if (rec.disposed) throw new Error(`character controller ${rec.handle} is disposed`);
    return rec;
  }

  function makeController(rec: ControllerRecord): CharacterController {
    const { cv } = rec;
    return {
      get handle() { return rec.handle; },
      move(direction, speed) {
        live(rec);
        requireVec("direction", direction, 2);
        requireNonNegative("speed", speed);
        const len = Math.hypot(direction[0], direction[1]);
        const k = len > 1e-9 ? speed / len : 0;
        const vy = readVec(cv.GetLinearVelocity())[1];
        const v = new jolt.Vec3(direction[0] * k, vy, direction[1] * k);
        cv.SetLinearVelocity(v);
        jolt.destroy(v);
      },
      jump() {
        live(rec);
        if (!isGroundedRec(rec)) return false;
        const cur = readVec(cv.GetLinearVelocity());
        const v = new jolt.Vec3(cur[0], rec.jumpSpeed, cur[2]);
        cv.SetLinearVelocity(v);
        jolt.destroy(v);
        return true;
      },
      setVelocity(v) {
        live(rec);
        requireVec("velocity", v, 3);
        const jv = new jolt.Vec3(...v);
        cv.SetLinearVelocity(jv);
        jolt.destroy(jv);
      },
      getVelocity() { live(rec); return readVec(cv.GetLinearVelocity()); },
      saveState(): CharacterSnapshot {
        live(rec);
        const r = cv.GetRotation();
        return {
          version: 1,
          position: readVec(cv.GetPosition()),
          rotation: [r.GetX(), r.GetY(), r.GetZ(), r.GetW()],
          velocity: readVec(cv.GetLinearVelocity()),
          gravity: [...rec.gravity] as Vec3,
          enabled: rec.enabled,
        };
      },
      restoreState(snap: CharacterSnapshot) {
        live(rec);
        validateSnapshot(snap);
        // Validate everything first, so a bad snapshot changes nothing.
        const jp = new jolt.RVec3(...snap.position);
        cv.SetPosition(jp); jolt.destroy(jp);
        const jq = new jolt.Quat(...snap.rotation);
        cv.SetRotation(jq); jolt.destroy(jq);
        const jv = new jolt.Vec3(...snap.velocity);
        cv.SetLinearVelocity(jv); jolt.destroy(jv);
        jolt.destroy(rec.gravityVec);
        rec.gravity = [...snap.gravity] as Vec3;
        rec.gravityVec = new jolt.Vec3(...snap.gravity);
        rec.enabled = snap.enabled;
      },
      setGravity(gv) {
        live(rec);
        requireVec("gravity", gv, 3);
        jolt.destroy(rec.gravityVec);
        rec.gravity = [gv[0], gv[1], gv[2]];
        rec.gravityVec = new jolt.Vec3(...gv);
      },
      setGroundSnap(distance) {
        live(rec);
        requireNonNegative("snapDistance", distance);
        const down = new jolt.Vec3(0, -distance, 0);
        rec.extSettings.mStickToFloorStepDown = down;
        jolt.destroy(down);
      },
      isGrounded() { live(rec); return isGroundedRec(rec); },
      getPosition() { live(rec); return readVec(cv.GetPosition()); },
      setPosition(p) {
        live(rec);
        requireVec("position", p, 3);
        const rp = new jolt.RVec3(...p);
        cv.SetPosition(rp);
        jolt.destroy(rp);
      },
      getRotation() {
        live(rec);
        const r = cv.GetRotation();
        return [r.GetX(), r.GetY(), r.GetZ(), r.GetW()];
      },
      setRotation(q) {
        live(rec);
        requireVec("rotation", q, 4);
        const ql = Math.hypot(...q);
        if (Math.abs(ql - 1) > 1e-4) throw new RangeError(`rotation must be a unit quaternion, length ${ql}`);
        const jq = new jolt.Quat(...q);
        cv.SetRotation(jq);
        jolt.destroy(jq);
      },
      setEnabled(enabled) {
        live(rec);
        if (typeof enabled !== "boolean") throw new TypeError("setEnabled expects a boolean");
        rec.enabled = enabled;
      },
      isEnabled() { live(rec); return rec.enabled; },
      isDisposed() { return rec.disposed; },
      dispose() { disposeController(rec); },
    };
  }

  function validateSnapshot(snap: unknown): asserts snap is CharacterSnapshot {
    if (typeof snap !== "object" || snap === null) throw new TypeError("snapshot must be an object");
    const s = snap as Record<string, unknown>;
    if (s.version !== 1) throw new RangeError(`unsupported snapshot version ${String(s.version)}`);
    const vec = (name: string, n: number) => {
      const v = s[name];
      if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === "number" && Number.isFinite(x))) {
        throw new RangeError(`snapshot.${name} must be ${n} finite numbers`);
      }
    };
    vec("position", 3); vec("velocity", 3); vec("gravity", 3); vec("rotation", 4);
    const q = s.rotation as number[];
    const ql = Math.hypot(q[0], q[1], q[2], q[3]);
    if (Math.abs(ql - 1) > 1e-4) throw new RangeError(`snapshot.rotation must be a unit quaternion, length ${ql}`);
    if (typeof s.enabled !== "boolean") throw new TypeError("snapshot.enabled must be a boolean");
  }

  function isGroundedRec(rec: ControllerRecord): boolean {
    return rec.cv.GetGroundState() === jolt.EGroundState_OnGround;
  }

  // Idempotent. Removes the controller from the character-vs-character set and frees its Jolt objects.
  function disposeController(rec: ControllerRecord): void {
    if (rec.disposed) return;
    rec.disposed = true;
    charVsChar.Remove(rec.cv);
    controllers.delete(rec.handle);
    jolt.destroy(rec.extSettings);
    jolt.destroy(rec.gravityVec);
    jolt.destroy(rec.cv);
  }

  // Legacy wrappers. They use the same controller implementation, so there is one movement path.
  function addCharacter(opts: CharacterControllerOptions = {}): Handle {
    return createCharacterController(opts).handle;
  }

  function recordOf(handle: Handle): ControllerRecord {
    const rec = controllers.get(handle);
    if (!rec) throw new Error(`Handle ${handle} is not a character`);
    return rec;
  }

  function moveCharacter(handle: Handle, { direction = [0, 0], speed = 4, jump = false }: MoveOptions = {}): void {
    const c = makeController(live(recordOf(handle)));
    c.move(direction as [number, number], speed);
    if (jump) c.jump();
  }

  function characterState(handle: Handle): CharacterState {
    const rec = live(recordOf(handle));
    const c = makeController(rec);
    const position = c.getPosition();
    const velocity = c.getVelocity();
    return {
      position,
      velocity,
      feetY: position[1] - rec.halfHeight - rec.radius,
      grounded: isGroundedRec(rec),
    };
  }

  // Capsule wireframe: two horizontal rings (top and bottom of the cylinder) and two vertical
  // half-circles, built from the controller's current centre, radius and half height. Pure
  // geometry: no Jolt objects are created or kept.
  const RING_POINTS = 16;
  function capsuleSegments(c: Vec3, r: number, h: number): Vec3[][] {
    const out: Vec3[][] = [];
    const ring = (y: number) => {
      const pts: Vec3[] = [];
      for (let i = 0; i <= RING_POINTS; i++) {
        const a = (i / RING_POINTS) * Math.PI * 2;
        pts.push([c[0] + Math.cos(a) * r, y, c[2] + Math.sin(a) * r]);
      }
      return pts;
    };
    out.push(ring(c[1] + h), ring(c[1] - h));
    // Vertical half-circles in the xy and zy planes, closing the capsule ends.
    for (const plane of ["xy", "zy"] as const) {
      const pts: Vec3[] = [];
      for (let i = 0; i <= RING_POINTS; i++) {
        const a = -Math.PI / 2 + (i / RING_POINTS) * Math.PI;   // -90 deg .. +90 deg, top cap
        const yTop: number = c[1] + h + Math.sin(a) * r;
        const cs: number = Math.cos(a) * r;
        pts.push(plane === "xy" ? [c[0] + cs, yTop, c[2]] : [c[0], yTop, c[2] + cs]);
      }
      for (let i = 0; i <= RING_POINTS; i++) {
        const a = Math.PI / 2 + (i / RING_POINTS) * Math.PI;    // +90 deg .. +270 deg, bottom cap
        const yBot: number = c[1] - h + Math.sin(a) * r;
        const cs: number = Math.cos(a) * r;
        pts.push(plane === "xy" ? [c[0] + cs, yBot, c[2]] : [c[0], yBot, c[2] + cs]);
      }
      out.push(pts);
    }
    return out;
  }

  function debugOf(rec: ControllerRecord): CharacterDebug {
    const center = readVec(rec.cv.GetPosition());
    return {
      handle: rec.handle,
      center,
      radius: rec.radius,
      halfHeight: rec.halfHeight,
      grounded: isGroundedRec(rec),
      velocity: readVec(rec.cv.GetLinearVelocity()),
      segments: capsuleSegments(center, rec.radius, rec.halfHeight),
    };
  }

  function debugCharacter(handle: Handle): CharacterDebug {
    return debugOf(live(recordOf(handle)));
  }

  function debugCharacters(): CharacterDebug[] {
    assertAlive();
    return [...controllers.values()].filter((rec) => !rec.disposed).map(debugOf);
  }

  // ---- Fixed-timestep simulation -----------------------------------------------------------

  let accumulator = 0;
  let totalFixedSteps = 0;

  function simulateFixed(substeps: number): void {
    // Characters first: CharacterVirtual needs the current broadphase before the rigid bodies step.
    for (const rec of controllers.values()) {
      if (!rec.enabled) continue;
      // Measured in this jolt-physics build: CharacterVirtual::Update does not integrate the
      // gravity argument into the velocity, so the controller does it. Airborne characters
      // gain gravity * dt; grounded characters do not keep a downward velocity (Jolt keeps
      // them on the floor through the ground contact and stick-to-floor step).
      const v = readVec(rec.cv.GetLinearVelocity());
      if (rec.cv.GetGroundState() === jolt.EGroundState_OnGround) {
        if (v[1] < 0) v[1] = 0;
      } else {
        v[0] += rec.gravity[0] * FIXED;
        v[1] += rec.gravity[1] * FIXED;
        v[2] += rec.gravity[2] * FIXED;
      }
      // Moving platforms: while standing on a body, the character moves with its surface.
      // The carried velocity is added for this move only and removed afterwards, so the
      // controller's own velocity (what getVelocity() reports) never includes the platform.
      // Airborne characters get no carry, which is what makes detachment happen on its own.
      const grounded = rec.cv.GetGroundState() === jolt.EGroundState_OnGround;
      // A character that is rising (jump just started) is not carried, even on the step where the
      // ground state still reads OnGround.
      const carry: Vec3 = grounded && v[1] <= 0 ? readVec(rec.cv.GetGroundVelocity()) : [0, 0, 0];
      const moved: Vec3 = [v[0] + carry[0], v[1] + carry[1], v[2] + carry[2]];
      const jv = new jolt.Vec3(moved[0], moved[1], moved[2]);
      rec.cv.SetLinearVelocity(jv);
      jolt.destroy(jv);
      rec.cv.ExtendedUpdate(
        FIXED, rec.gravityVec, rec.extSettings,
        charBpFilter, charObjFilter, charBodyFilter, charShapeFilter, tempAllocator,
      );
      if (carry[0] !== 0 || carry[1] !== 0 || carry[2] !== 0) {
        const after = readVec(rec.cv.GetLinearVelocity());
        const own = new jolt.Vec3(after[0] - carry[0], after[1] - carry[1], after[2] - carry[2]);
        rec.cv.SetLinearVelocity(own);
        jolt.destroy(own);
      }
      // Ground-state transitions. The first step only records the state, so starting on the
      // floor does not produce a spurious "landed" event.
      // Body contacts: report only the start of a contact, not every step it persists.
      const own = readVec(rec.cv.GetLinearVelocity());
      const contacts = rec.cv.GetActiveContacts();
      const now = new Set<number>();
      for (let i = 0, n = contacts.size(); i < n; i++) {
        const ct = contacts.at(i);
        if (!ct.get_mHadCollision()) continue;
        const bodyIndex = ct.get_mBodyB().GetIndex();
        // Only rigid bodies this world owns count. Other characters are not in byJoltId, so
        // character-vs-character contacts are skipped here.
        if (!byJoltId.has(bodyIndex)) continue;
        now.add(bodyIndex);
        // Opt-in pushing: a dynamic body the character touches takes its horizontal velocity.
        if (rec.pushDynamicBodies && (own[0] !== 0 || own[2] !== 0)) {
          const handle = byJoltId.get(bodyIndex)!;
          const body = bodies.get(handle);
          if (body && body.GetMotionType() === jolt.EMotionType_Dynamic) {
            const pv = new jolt.Vec3(own[0], 0, own[2]);
            bi.SetLinearVelocity(body.GetID(), pv);
            jolt.destroy(pv);
          }
        }
      }
      for (const idx of now) {
        if (rec.touching.has(idx)) continue;
        queue.push({ type: "characterContact", character: rec.handle, body: byJoltId.get(idx) });
      }
      rec.touching = now;
      const nowGrounded = isGroundedRec(rec);
      if (rec.wasGrounded === false && nowGrounded) queue.push({ type: "characterLanded", character: rec.handle });
      if (rec.wasGrounded === true && !nowGrounded) queue.push({ type: "characterLeftGround", character: rec.handle });
      rec.wasGrounded = nowGrounded;
    }
    ji.Step(FIXED, substeps);
    totalFixedSteps++;
  }

  // Runs whole fixed steps for the time given. Remainder carries to the next call.
  function step(dt: number, substeps = 1): number {
    assertAlive();
    if (typeof dt !== "number" || !Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`step dt must be a finite number >= 0, got ${String(dt)}`);
    }
    if (!Number.isInteger(substeps) || substeps < 1) {
      throw new RangeError(`substeps must be an integer >= 1, got ${String(substeps)}`);
    }
    if (stepFailed) {
      throw new Error(
        `physics simulation failed at step ${stepFailed.step}: ${stepFailed.message}; ` +
        "the world is stopped and will not step again; create a new world",
      );
    }
    accumulator += dt;
    let n = 0;
    while (accumulator >= FIXED - STEP_EPSILON && n < MAX_FIXED_STEPS_PER_CALL) {
      try {
        simulateFixed(substeps);
      } catch (err) {
        // Record, stop, and let the caller see the original error. The world is never stepped again.
        stepFailed = errorLog.record(err, totalFixedSteps, "step");
        accumulator = 0;
        throw err;
      }
      accumulator -= FIXED;
      n++;
    }
    if (accumulator >= FIXED - STEP_EPSILON) accumulator = 0; // drop backlog after a very long frame
    if (accumulator < STEP_EPSILON) accumulator = 0;
    return n;
  }

  function drainEvents(): WorldEvent[] {
    return queue.drain();
  }

  // Constraints. Each one is kept with the two body handles it joins, so removing a body removes its
  // constraints first; Jolt must not be left holding a constraint to a freed body. The kind and a
  // copy of the parameters are kept for the debug view; they are never read back by Jolt.
  const constraints = new Map<Handle, { joltConstraint: any; a: Handle; b: Handle; kind: "hinge" | "distance"; info: Record<string, unknown> }>();
  let nextConstraintHandle = 1;

  function requireDistinctLiveBodies(a: Handle, b: Handle): [any, any] {
    if (a === b) throw new RangeError("a constraint needs two different bodies");
    const ba = bodies.get(a);
    const bb = bodies.get(b);
    if (!ba || !bb) throw new RangeError("a constraint needs two live bodies; add both before constraining them");
    return [ba, bb];
  }

  function unitOrThrow(name: string, v: Vec3): Vec3 {
    requireVec(name, v, 3);
    const len = Math.hypot(v[0], v[1], v[2]);
    if (!(len > 1e-9)) throw new RangeError(`${name} must not be the zero vector`);
    return [v[0] / len, v[1] / len, v[2] / len];
  }

  // A unit vector perpendicular to `axis`, used as the hinge's normal axis when none is given.
  function perpendicularTo(axis: Vec3): Vec3 {
    const ref: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const c: Vec3 = [axis[1] * ref[2] - axis[2] * ref[1], axis[2] * ref[0] - axis[0] * ref[2], axis[0] * ref[1] - axis[1] * ref[0]];
    const len = Math.hypot(c[0], c[1], c[2]);
    return [c[0] / len, c[1] / len, c[2] / len];
  }

  function addConstraint(desc: ConstraintDesc): Handle {
    assertAlive();
    const [ba, bb] = requireDistinctLiveBodies(desc.a, desc.b);
    let settings: any;
    if (desc.kind === "hinge") {
      requireVec("hinge anchor", desc.anchor, 3);
      const axis = unitOrThrow("hinge axis", desc.axis);
      const normal = desc.normal ? unitOrThrow("hinge normal", desc.normal) : perpendicularTo(axis);
      settings = new jolt.HingeConstraintSettings();
      settings.mSpace = jolt.EConstraintSpace_WorldSpace;
      settings.mPoint1 = new jolt.RVec3(...desc.anchor);
      settings.mPoint2 = new jolt.RVec3(...desc.anchor);
      settings.mHingeAxis1 = new jolt.Vec3(...axis);
      settings.mHingeAxis2 = new jolt.Vec3(...axis);
      settings.mNormalAxis1 = new jolt.Vec3(...normal);
      settings.mNormalAxis2 = new jolt.Vec3(...normal);
      if (desc.limits) {
        const [lo, hi] = desc.limits;
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) throw new RangeError(`hinge limits must be finite, with min <= max, got [${lo}, ${hi}]`);
        settings.mLimitsMin = lo;
        settings.mLimitsMax = hi;
      }
    } else if (desc.kind === "distance") {
      requireVec("distance anchorA", desc.anchorA, 3);
      requireVec("distance anchorB", desc.anchorB, 3);
      if (desc.minDistance !== undefined) requireNonNegative("minDistance", desc.minDistance);
      if (desc.maxDistance !== undefined) requireNonNegative("maxDistance", desc.maxDistance);
      if (desc.minDistance !== undefined && desc.maxDistance !== undefined && desc.minDistance > desc.maxDistance) {
        throw new RangeError(`minDistance (${desc.minDistance}) must not exceed maxDistance (${desc.maxDistance})`);
      }
      settings = new jolt.DistanceConstraintSettings();
      settings.mSpace = jolt.EConstraintSpace_WorldSpace;
      settings.mPoint1 = new jolt.RVec3(...desc.anchorA);
      settings.mPoint2 = new jolt.RVec3(...desc.anchorB);
      // Jolt treats a negative limit as "keep the distance at creation time".
      settings.mMinDistance = desc.minDistance ?? -1;
      settings.mMaxDistance = desc.maxDistance ?? -1;
    } else {
      throw new RangeError(`unknown constraint kind: ${String((desc as any).kind)}`);
    }
    const joltConstraint = settings.Create(ba, bb);
    jolt.destroy(settings);
    system.AddConstraint(joltConstraint);
    // A body at rest may be asleep; wake both so the constraint acts on the next step.
    bi.ActivateBody(ba.GetID());
    bi.ActivateBody(bb.GetID());
    const handle = nextConstraintHandle++;
    const info: Record<string, unknown> = desc.kind === "hinge"
      ? { anchor: [...desc.anchor] as Vec3, axis: [...desc.axis] as Vec3, limits: desc.limits ? ([desc.limits[0], desc.limits[1]] as [number, number]) : null }
      : {
          anchorA: [...desc.anchorA] as Vec3,
          anchorB: [...desc.anchorB] as Vec3,
          minDistance: desc.minDistance ?? null,
          maxDistance: desc.maxDistance ?? null,
        };
    constraints.set(handle, { joltConstraint, a: desc.a, b: desc.b, kind: desc.kind, info });
    return handle;
  }

  function debugConstraints(): ConstraintDebug[] {
    assertAlive();
    const out: ConstraintDebug[] = [];
    for (const [handle, rec] of constraints) {
      const base = { handle, kind: rec.kind, a: rec.a, b: rec.b };
      out.push(rec.kind === "hinge"
        ? { ...base, ...(rec.info as { anchor: Vec3; axis: Vec3; limits: [number, number] | null }) }
        : { ...base, ...(rec.info as { anchorA: Vec3; anchorB: Vec3; minDistance: number | null; maxDistance: number | null }) });
    }
    return out;
  }

  // Jolt frees the constraint inside RemoveConstraint (the reference count is 1 and owned by the
  // system call), so the pointer must not be touched afterwards. Calling destroy() on it again
  // fails inside the WASM module. Both bodies are woken: a body at rest is asleep, and removing
  // the constraint would otherwise leave it hanging.
  function removeConstraint(handle: Handle): void {
    const rec = constraints.get(handle);
    if (!rec) return;
    constraints.delete(handle);
    system.RemoveConstraint(rec.joltConstraint);
    const ba = bodies.get(rec.a);
    const bb = bodies.get(rec.b);
    if (ba) bi.ActivateBody(ba.GetID());
    if (bb) bi.ActivateBody(bb.GetID());
  }

  function removeConstraintsOf(body: Handle): void {
    for (const [h, rec] of [...constraints]) {
      if (rec.a === body || rec.b === body) removeConstraint(h);
    }
  }

  // Idempotent: a second call is a no-op, so the WASM interface is freed exactly once.
  let disposed = false;
  function destroy(): void {
    if (disposed) return;
    disposed = true;
    queue.clear();
    for (const rec of [...controllers.values()]) disposeController(rec);
    for (const h of [...constraints.keys()]) removeConstraint(h);
    for (const h of [...bodies.keys()]) removeBody(h);
    jolt.destroy(charVsChar);
    jolt.destroy(charBpFilter);
    jolt.destroy(charObjFilter);
    jolt.destroy(charBodyFilter);
    jolt.destroy(charShapeFilter);
    jolt.destroy(listener);
    jolt.destroy(ji);
  }

  function assertAlive(): void {
    if (disposed) throw new Error("physics world is destroyed; create a new world");
  }

  // Rebase all physics bodies by the given delta. Used when the world origin is rebased so that
  // physics coordinates stay numerically stable far from (0,0,0). Bodies are moved in world space;
  // dynamic bodies keep their velocities, static/kinematic bodies are teleported.
  function rebaseOrigin(delta: Vec3): void {
    assertAlive();
    const dx = delta[0], dy = delta[1], dz = delta[2];
    for (const body of bodies.values()) {
      const p = bi.GetPosition(body.GetID());
      body.SetPosition(new jolt.RVec3(p.GetX() + dx, p.GetY() + dy, p.GetZ() + dz), jolt.EActivation_Activate);
    }
    for (const rec of controllers.values()) {
      if (rec.disposed) continue;
      const cv = rec.cv;
      const cur = readVec(cv.GetPosition());
      cv.SetPosition(new jolt.RVec3(cur[0] + dx, cur[1] + dy, cur[2] + dz));
    }
  }

  return {
    fixedTimestep: FIXED,
    addBody, removeBody, getPose, debugBodies, setPose, setLinearVelocity,
    raycast, step, drainEvents, eventStats: () => queue.stats(), destroy,
    bodyCount: () => bodies.size + controllers.size,
    memoryStats: () => ({
      wasmHeapBytes: jolt.HEAPU8.byteLength,
      bodies: bodies.size,
      controllers: controllers.size,
    }),
    createCharacterController: (opts?) => { assertAlive(); return createCharacterController(opts); },
    addCharacter, moveCharacter, characterState, debugCharacter, debugCharacters, addHeightField,
    addConstraint, removeConstraint, constraintCount: () => constraints.size, debugConstraints,
    errors: () => errorLog.list(),
    failed: () => stepFailed !== null,
    clearErrors: () => errorLog.clear(),
    rebaseOrigin,
  };
}
