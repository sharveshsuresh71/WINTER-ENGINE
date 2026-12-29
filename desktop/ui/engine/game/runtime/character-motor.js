/** Kinematic capsule motor. Query adapter must ignore the controlled character in its collision filters. */
export class CharacterMotor {
    constructor(options) {
        this.options = options;
        if (options.radius <= 0 || options.height <= options.radius * 2)
            throw new RangeError('Invalid capsule dimensions');
        this.maxSlopeCos = Math.cos((options.maxSlopeDegrees ?? 48) * Math.PI / 180);
    }
    move(position, displacement, query, allowSnap = true) {
        const step = Math.max(0, optionsValue(this.options.stepHeight, 0.35)), snap = Math.max(0, optionsValue(this.options.snapDistance, 0.25));
        const target = [position[0] + displacement[0], position[1] + displacement[1], position[2] + displacement[2]];
        const hit = query.sweep(position, target, this.options.radius, this.options.height);
        let next = target, blocked = false;
        if (hit && hit.fraction < 1) {
            blocked = true;
            const horizontalLen = Math.hypot(displacement[0], displacement[2]);
            const walkable = hit.normal[1] >= this.maxSlopeCos;
            if (!walkable && horizontalLen > 1e-6 && step > 0) {
                const raised = [position[0], position[1] + step, position[2]], raisedTarget = [target[0], target[1] + step, target[2]];
                const upBlocked = query.sweep(position, raised, this.options.radius, this.options.height);
                const forwardBlocked = upBlocked ? upBlocked : query.sweep(raised, raisedTarget, this.options.radius, this.options.height);
                if (!forwardBlocked) {
                    const down = query.ground([raisedTarget[0], raisedTarget[1] + snap, raisedTarget[2]], step + snap * 2);
                    if (down && down.normal[1] >= this.maxSlopeCos && raisedTarget[1] - down.point[1] <= step + snap) {
                        next = [raisedTarget[0], down.point[1], raisedTarget[2]];
                        blocked = false;
                    }
                }
            }
            if (blocked) {
                const allowed = Math.max(0, hit.fraction - 1e-3);
                next = [position[0] + displacement[0] * allowed, position[1] + displacement[1] * allowed, position[2] + displacement[2] * allowed];
            }
        }
        let grounded = false, normal = [0, 1, 0];
        const ground = allowSnap ? query.ground([next[0], next[1] + snap, next[2]], snap * 2 + 0.05) : null;
        if (ground && ground.normal[1] >= this.maxSlopeCos && Math.abs(next[1] - ground.point[1]) <= snap + 0.05) {
            next = [next[0], ground.point[1], next[2]];
            grounded = true;
            normal = ground.normal;
        }
        return { position: next, grounded, groundNormal: normal, blocked };
    }
}
function optionsValue(v, fallback) { return v === undefined ? fallback : v; }
