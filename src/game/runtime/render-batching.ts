import type { Plane } from "../../render/camera.js";
import { aabbInFrustum } from "../../render/camera.js";
import type { Vec3 } from "../../render/math.js";
import { LodHysteresis, type LodLevel } from "./lod.js";

export interface RenderInstance<T> { id: string; position: Vec3; boundsMin: Vec3; boundsMax: Vec3; payload: T; }
export interface VisibleInstance<T> extends RenderInstance<T> { lod: number; }
export interface BatchResult<T> { visible: VisibleInstance<T>[]; culled: number; byLod: Map<number, VisibleInstance<T>[]>; }

/** CPU visibility + stable per-instance LOD selection before GPU instance-buffer upload. */
export class InstanceCuller<T> {
  private lodSelectors = new Map<string, LodHysteresis<number>>();
  constructor(private readonly levels: readonly LodLevel<number>[], private readonly hysteresis = 0.1) {
    if (!levels.length) throw new RangeError("at least one LOD level is required");
    let last = -Infinity;
    for (const level of levels) { if (!Number.isFinite(level.distance) || level.distance < 0 || level.distance < last) throw new RangeError("LOD levels must have ascending finite distances"); last = level.distance; }
  }
  collect(instances: readonly RenderInstance<T>[], planes: readonly Plane[], cameraPosition: Vec3): BatchResult<T> {
    const visible: VisibleInstance<T>[] = [], byLod = new Map<number, VisibleInstance<T>[]>(); let culled = 0;
    for (const instance of instances) {
      if (!aabbInFrustum(planes as Plane[], instance.boundsMin, instance.boundsMax)) { culled++; continue; }
      let selector = this.lodSelectors.get(instance.id);
      if (!selector) { selector = new LodHysteresis(this.levels, this.hysteresis); this.lodSelectors.set(instance.id, selector); }
      const distance = Math.hypot(instance.position[0]-cameraPosition[0], instance.position[1]-cameraPosition[1], instance.position[2]-cameraPosition[2]);
      const asset = selector.select(distance); const lod = this.levels.findIndex(level => level.asset === asset);
      const item = { ...instance, lod }; visible.push(item); const group = byLod.get(lod) ?? []; group.push(item); byLod.set(lod, group);
    }
    const live = new Set(instances.map(x => x.id)); for (const id of this.lodSelectors.keys()) if (!live.has(id)) this.lodSelectors.delete(id);
    return { visible, culled, byLod };
  }
}
