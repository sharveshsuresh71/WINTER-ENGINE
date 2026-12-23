// 3D physics for Winter, built on Jolt (MIT) through the `jolt-physics` WASM build.
// Entities are linked by id; the rest of the engine never touches Jolt objects.
// Jolt's embind classes are typed loosely here (`any`); the public API below is typed.
import Jolt from "jolt-physics";

export const LAYER_STATIC = 0;
export const LAYER_MOVING = 1;
const OBJECT_LAYERS = 2;
const BP_LAYERS = 2;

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
};

export interface HeightFieldDesc {
  heights: ArrayLike<number>;
  sampleCount: number;
  cellSize?: number;
  position?: Vec3;
}

export interface RayHit {
  handle: Handle | undefined;
  distance: number;
  point: Vec3;
}

export interface ContactEvent {
  type: "contactAdded";
  a: unknown;
  b: unknown;
}

export interface CharacterOptions {
  position?: Vec3;
  radius?: number;
  halfHeight?: number;
  jumpSpeed?: number;
  mass?: number;
}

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

interface CharacterInfo {
  halfHeight: number;
  radius: number;
  jumpSpeed: number;
}

export interface World3D {
  jolt: any;
  system: any;
  bi: any;
  addBody(desc: BodyDesc): Handle;
  removeBody(handle: Handle): void;
  getPose(handle: Handle): { position: Vec3; rotation: Quat };
  setPose(handle: Handle, position: Vec3, rotation?: Quat): void;
  setLinearVelocity(handle: Handle, v: Vec3): void;
  raycast(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null;
  step(dt: number, substeps?: number): void;
  drainEvents(): ContactEvent[];
  destroy(): void;
  bodyCount(): number;
  addCharacter(opts?: CharacterOptions): Handle;
  moveCharacter(handle: Handle, opts?: MoveOptions): void;
  characterState(handle: Handle): CharacterState;
  addHeightField(desc: HeightFieldDesc): Handle;
}

export async function createWorld3D({ gravity = [0, -9.81, 0] as Vec3, maxBodies = 4096 } = {}): Promise<World3D> {
  const jolt: any = await (Jolt as any)();

  const pairFilter = new jolt.ObjectLayerPairFilterTable(OBJECT_LAYERS);
  pairFilter.EnableCollision(LAYER_STATIC, LAYER_MOVING);
  pairFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
  pairFilter.DisableCollision(LAYER_STATIC, LAYER_STATIC);

  const bpLayers = new jolt.BroadPhaseLayerInterfaceTable(OBJECT_LAYERS, BP_LAYERS);
  bpLayers.MapObjectToBroadPhaseLayer(LAYER_STATIC, new jolt.BroadPhaseLayer(0));
  bpLayers.MapObjectToBroadPhaseLayer(LAYER_MOVING, new jolt.BroadPhaseLayer(1));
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

  // Collision events: Jolt calls these during Step; we queue them for the game.
  const events: ContactEvent[] = [];
  const listener = new jolt.ContactListenerJS();
  listener.OnContactValidate = () => jolt.ValidateResult_AcceptAllContactsForThisBodyPair;
  listener.OnContactPersisted = () => {};
  listener.OnContactRemoved = () => {};
  listener.OnContactAdded = (b1: unknown, b2: unknown) => {
    events.push({ type: "contactAdded", a: b1, b: b2 });
  };
  system.SetContactListener(listener);

  const bodies = new Map<Handle, any>();     // handle -> Jolt body
  const byJoltId = new Map<number, Handle>(); // Jolt body index -> handle
  let nextHandle = 1;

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
    return handle;
  }

  function addBody(desc: BodyDesc): Handle {
    const motion: Motion = desc.motion ?? (desc.dynamic === false ? "static" : "dynamic");
    const layer = motion === "dynamic" ? LAYER_MOVING : LAYER_STATIC;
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
    bi.RemoveBody(body.GetID());
    bi.DestroyBody(body.GetID());
    bodies.delete(handle);
    byJoltId.delete(body.GetID().GetIndex());
  }

  function getPose(handle: Handle) {
    const body = bodies.get(handle)!;
    const p = bi.GetPosition(body.GetID());
    const r = bi.GetRotation(body.GetID());
    return { position: [p.GetX(), p.GetY(), p.GetZ()] as Vec3, rotation: [r.GetX(), r.GetY(), r.GetZ(), r.GetW()] as Quat };
  }

  function setPose(handle: Handle, position: Vec3, rotation: Quat = [0, 0, 0, 1]): void {
    const body = bodies.get(handle)!;
    bi.SetPositionAndRotation(body.GetID(), new jolt.RVec3(...position), new jolt.Quat(...rotation), jolt.EActivation_Activate);
  }

  function setLinearVelocity(handle: Handle, v: Vec3): void {
    bi.SetLinearVelocity(bodies.get(handle)!.GetID(), new jolt.Vec3(...v));
  }

  // Raycast: returns { handle, distance, point } for the closest hit, or null.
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

  function step(dt: number, substeps = 1): void {
    ji.Step(dt, substeps);
  }

  function drainEvents(): ContactEvent[] {
    return events.splice(0, events.length);
  }

  // Character: an upright dynamic capsule. Translation on all axes and yaw only
  // (Jolt AllowedDOFs bits: TranslationX|Y|Z = 1|2|4, RotationY = 16), so it never tips.
  const CHARACTER_DOFS = 1 | 2 | 4 | 16;
  const characters = new Map<Handle, CharacterInfo>();

  function addCharacter({ position = [0, 1, 0], radius = 0.3, halfHeight = 0.6, jumpSpeed = 5, mass = 70 }: CharacterOptions = {}): Handle {
    const creation = new jolt.BodyCreationSettings(
      new jolt.CapsuleShapeSettings(halfHeight, radius).Create().Get(),
      new jolt.RVec3(...position),
      new jolt.Quat(0, 0, 0, 1),
      jolt.EMotionType_Dynamic,
      LAYER_MOVING,
    );
    creation.mAllowedDOFs = CHARACTER_DOFS;
    creation.mFriction = 0.6;
    creation.mOverrideMassProperties = jolt.EOverrideMassProperties_CalculateInertia;
    creation.mMassPropertiesOverride.mMass = mass;
    const body = bi.CreateBody(creation);
    jolt.destroy(creation);
    bi.AddBody(body.GetID(), jolt.EActivation_Activate);
    const handle = register(body);
    characters.set(handle, { halfHeight, radius, jumpSpeed });
    return handle;
  }

  // Sets horizontal velocity from a move direction (x, z) and speed; keeps the
  // vertical velocity Jolt computed. Jump is accepted only when the vertical speed is near zero.
  function moveCharacter(handle: Handle, { direction = [0, 0], speed = 4, jump = false }: MoveOptions = {}): void {
    const info = characters.get(handle);
    if (!info) throw new Error(`Handle ${handle} is not a character`);
    const body = bodies.get(handle)!;
    const v = bi.GetLinearVelocity(body.GetID());
    const vy: number = v.GetY();
    const len = Math.hypot(direction[0], direction[1]);
    const k = len > 1e-9 ? speed / len : 0;
    const grounded = Math.abs(vy) < 0.05;
    const newY = jump && grounded ? info.jumpSpeed : vy;
    bi.SetLinearVelocity(body.GetID(), new jolt.Vec3(direction[0] * k, newY, direction[1] * k));
  }

  function characterState(handle: Handle): CharacterState {
    const body = bodies.get(handle)!;
    const p = bi.GetPosition(body.GetID());
    const v = bi.GetLinearVelocity(body.GetID());
    const info = characters.get(handle)!;
    return {
      position: [p.GetX(), p.GetY(), p.GetZ()],
      velocity: [v.GetX(), v.GetY(), v.GetZ()],
      feetY: p.GetY() - info.halfHeight - info.radius,
      grounded: Math.abs(v.GetY()) < 0.05,
    };
  }

  function destroy(): void {
    characters.clear();
    for (const h of [...bodies.keys()]) removeBody(h);
    jolt.destroy(ji);
  }

  return {
    jolt, system, bi, addBody, removeBody, getPose, setPose, setLinearVelocity,
    raycast, step, drainEvents, destroy, bodyCount: () => bodies.size,
    addCharacter, moveCharacter, characterState, addHeightField,
  };
}
