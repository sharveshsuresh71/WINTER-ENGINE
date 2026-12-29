import { aabbInFrustum } from "../../render/camera.js";
import { LodHysteresis } from "./lod.js";
/** CPU visibility + stable per-instance LOD selection before GPU instance-buffer upload. */
export class InstanceCuller {
    constructor(levels, hysteresis = 0.1) {
        this.levels = levels;
        this.hysteresis = hysteresis;
        this.lodSelectors = new Map();
        if (!levels.length)
            throw new RangeError("at least one LOD level is required");
        let last = -Infinity;
        for (const level of levels) {
            if (!Number.isFinite(level.distance) || level.distance < 0 || level.distance < last)
                throw new RangeError("LOD levels must have ascending finite distances");
            last = level.distance;
        }
    }
    collect(instances, planes, cameraPosition) {
        const visible = [], byLod = new Map();
        let culled = 0;
        for (const instance of instances) {
            if (!aabbInFrustum(planes, instance.boundsMin, instance.boundsMax)) {
                culled++;
                continue;
            }
            let selector = this.lodSelectors.get(instance.id);
            if (!selector) {
                selector = new LodHysteresis(this.levels, this.hysteresis);
                this.lodSelectors.set(instance.id, selector);
            }
            const distance = Math.hypot(instance.position[0] - cameraPosition[0], instance.position[1] - cameraPosition[1], instance.position[2] - cameraPosition[2]);
            const asset = selector.select(distance);
            const lod = this.levels.findIndex(level => level.asset === asset);
            const item = { ...instance, lod };
            visible.push(item);
            const group = byLod.get(lod) ?? [];
            group.push(item);
            byLod.set(lod, group);
        }
        const live = new Set(instances.map(x => x.id));
        for (const id of this.lodSelectors.keys())
            if (!live.has(id))
                this.lodSelectors.delete(id);
        return { visible, culled, byLod };
    }
}
