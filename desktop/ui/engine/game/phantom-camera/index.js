const v2 = (x, y) => ({ x, y });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
export class PhantomCamera2D {
    constructor(options = {}) {
        this.position = { x: 0, y: 0 };
        this.zoom = 1;
        this.enabled = true;
        this.priority = 0;
        this.smoothing = clamp(options.smoothing ?? 12, 0, 60);
        this.deadZone = options.deadZone ?? v2(0, 0);
        this.limits = options.limits;
        this.offset = options.offset ?? v2(0, 0);
    }
    update(target, dt) { if (!this.enabled)
        return this.position; const desired = { x: target.x + this.offset.x, y: target.y + this.offset.y }; const dx = desired.x - this.position.x, dy = desired.y - this.position.y; const dz = this.deadZone; const goal = { x: Math.abs(dx) <= dz.x / 2 ? this.position.x : desired.x - Math.sign(dx) * dz.x / 2, y: Math.abs(dy) <= dz.y / 2 ? this.position.y : desired.y - Math.sign(dy) * dz.y / 2 }; const t = this.smoothing === 0 ? 1 : 1 - Math.exp(-this.smoothing * Math.max(0, dt)); this.position = { x: lerp(this.position.x, goal.x, t), y: lerp(this.position.y, goal.y, t) }; if (this.limits)
        this.position = { x: clamp(this.position.x, this.limits.min.x, this.limits.max.x), y: clamp(this.position.y, this.limits.min.y, this.limits.max.y) }; return { ...this.position }; }
}
export class PhantomCamera3D {
    constructor() {
        this.position = { x: 0, y: 0, z: 0 };
        this.enabled = true;
        this.priority = 0;
        this.smoothing = 8;
    }
    update(target, dt) { if (!this.enabled)
        return this.position; const t = this.smoothing <= 0 ? 1 : 1 - Math.exp(-this.smoothing * Math.max(0, dt)); this.position = { x: lerp(this.position.x, target.x, t), y: lerp(this.position.y, target.y, t), z: lerp(this.position.z, target.z, t) }; return { ...this.position }; }
}
export class CameraManager {
    constructor() {
        this.cameras = [];
    }
    add(camera) { if (!this.cameras.includes(camera))
        this.cameras.push(camera); this.select(); }
    remove(camera) { this.cameras = this.cameras.filter(c => c !== camera); this.select(); }
    select() { this.active = this.cameras.filter(c => c.enabled).sort((a, b) => b.priority - a.priority)[0]; return this.active; }
}
