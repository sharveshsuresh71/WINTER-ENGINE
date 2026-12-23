// Winter physics backend: Jolt Physics (MIT, Jorrit Rouwe) compiled to WebAssembly
// via the `jolt-physics` npm package. Winter's game code talks only to this
// wrapper, so the backend can be swapped without touching game scripts.
import Jolt from "jolt-physics";

export const LAYER_STATIC = 0;   // floors, walls, level geometry
export const LAYER_MOVING = 1;   // dynamic bodies, characters

const NUM_OBJECT_LAYERS = 2;
const NUM_BROADPHASE_LAYERS = 2;

export interface PhysicsWorldOptions {
  gravity?: [number, number, number];
  maxBodies?: number;
}

export interface SimpleBodyDesc {
  shape?: "box" | "sphere";
  size?: number[];
  position?: [number, number, number];
  dynamic?: boolean;
}

export async function createPhysicsWorld({ gravity = [0, -9.81, 0], maxBodies = 4096 }: PhysicsWorldOptions = {}) {
  const jolt: any = await (Jolt as any)();

  // Collision rules: static <-> moving collide; static <-> static does not.
  const pairFilter = new jolt.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
  pairFilter.EnableCollision(LAYER_STATIC, LAYER_MOVING);
  pairFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
  pairFilter.DisableCollision(LAYER_STATIC, LAYER_STATIC);

  const bpLayers = new jolt.BroadPhaseLayerInterfaceTable(NUM_OBJECT_LAYERS, NUM_BROADPHASE_LAYERS);
  bpLayers.MapObjectToBroadPhaseLayer(LAYER_STATIC, new jolt.BroadPhaseLayer(0));
  bpLayers.MapObjectToBroadPhaseLayer(LAYER_MOVING, new jolt.BroadPhaseLayer(1));

  const objVsBp = new jolt.ObjectVsBroadPhaseLayerFilterTable(
    bpLayers, NUM_BROADPHASE_LAYERS, pairFilter, NUM_OBJECT_LAYERS,
  );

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
  const bodyInterface = system.GetBodyInterface();

  const bodies = new Map<number, { body: any }>(); // handle -> { body }
  let nextId = 1;

  function addBody({ shape = "box", size = [0.5, 0.5, 0.5], position = [0, 0, 0], dynamic = true }: SimpleBodyDesc): number {
    const shapeObj = shape === "sphere"
      ? new jolt.SphereShapeSettings(size[0]).Create().Get()
      : new jolt.BoxShapeSettings(new jolt.Vec3(...size)).Create().Get();
    const creation = new jolt.BodyCreationSettings(
      shapeObj,
      new jolt.RVec3(...position),
      new jolt.Quat(0, 0, 0, 1),
      dynamic ? jolt.EMotionType_Dynamic : jolt.EMotionType_Static,
      dynamic ? LAYER_MOVING : LAYER_STATIC,
    );
    const body = bodyInterface.CreateBody(creation);
    jolt.destroy(creation);
    bodyInterface.AddBody(body.GetID(), dynamic ? jolt.EActivation_Activate : jolt.EActivation_DontActivate);
    const handle = nextId++;
    bodies.set(handle, { body });
    return handle;
  }

  function getPosition(handle: number): [number, number, number] {
    const p = bodyInterface.GetPosition(bodies.get(handle)!.body.GetID());
    return [p.GetX(), p.GetY(), p.GetZ()];
  }

  function setLinearVelocity(handle: number, v: [number, number, number]): void {
    bodyInterface.SetLinearVelocity(bodies.get(handle)!.body.GetID(), new jolt.Vec3(...v));
  }

  function step(dt: number, substeps = 1): void {
    ji.Step(dt, substeps);
  }

  function destroy(): void {
    for (const { body } of bodies.values()) {
      bodyInterface.RemoveBody(body.GetID());
      bodyInterface.DestroyBody(body.GetID());
    }
    bodies.clear();
    jolt.destroy(ji);
  }

  return { jolt, addBody, getPosition, setLinearVelocity, step, destroy, bodyCount: () => bodies.size };
}
