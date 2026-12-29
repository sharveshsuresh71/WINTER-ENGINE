const length = (v) => Math.hypot(v[0], v[1], v[2]);
/** Runtime navigation agent with Detour path queries, acceleration-limited steering and local obstacle avoidance. */
export class NavigationAgent {
    constructor(nav, position, options = {}) {
        this.nav = nav;
        this.velocity = [0, 0, 0];
        this.path = [];
        this.waypointIndex = 0;
        this.destination = null;
        this.position = [...position];
        this.speed = positive(options.speed ?? 3, 'speed');
        this.acceleration = positive(options.acceleration ?? 12, 'acceleration');
        this.stoppingDistance = positive(options.stoppingDistance ?? 0.15, 'stoppingDistance', true);
        this.waypointTolerance = positive(options.waypointTolerance ?? 0.2, 'waypointTolerance');
        this.avoidanceRadius = positive(options.avoidanceRadius ?? 1.2, 'avoidanceRadius');
        this.avoidanceWeight = positive(options.avoidanceWeight ?? 1.5, 'avoidanceWeight', true);
        this.maxPathPoints = Math.floor(positive(options.maxPathPoints ?? 256, 'maxPathPoints'));
    }
    get state() { return { position: [...this.position], velocity: [...this.velocity], destination: this.destination && [...this.destination], moving: this.destination !== null, path: this.path.map(p => [...p]), waypointIndex: this.waypointIndex }; }
    setPosition(position) { this.position = [...position]; this.velocity = [0, 0, 0]; }
    setDestination(destination) {
        const result = this.nav.findPath(this.position, destination, this.maxPathPoints);
        if (result.status !== 'ok' || result.points.length === 0) {
            this.stop();
            return false;
        }
        this.destination = [...destination];
        this.path = result.points.map(p => [...p]);
        this.waypointIndex = Math.min(1, this.path.length - 1);
        return true;
    }
    stop() { this.destination = null; this.path = []; this.waypointIndex = 0; this.velocity = [0, 0, 0]; }
    /** Advance one simulation step. Returns the new world position; call from the game's fixed/update loop. */
    update(deltaSeconds, obstacles = []) {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0)
            throw new RangeError('deltaSeconds must be finite and >= 0');
        if (!this.destination || deltaSeconds === 0)
            return [...this.position];
        let target = this.path[this.waypointIndex] ?? this.destination;
        let to = sub(target, this.position);
        while (this.waypointIndex < this.path.length - 1 && length(to) <= this.waypointTolerance) {
            target = this.path[++this.waypointIndex];
            to = sub(target, this.position);
        }
        const remaining = length(sub(this.destination, this.position));
        if (remaining <= this.stoppingDistance) {
            this.position = [...this.destination];
            this.stop();
            return [...this.position];
        }
        let desired = normalize(to);
        let avoid = [0, 0, 0];
        for (const obstacle of obstacles) {
            const away = sub(this.position, obstacle.position);
            const d = length(away);
            const range = this.avoidanceRadius + Math.max(0, obstacle.radius);
            if (d > 1e-5 && d < range) {
                const strength = (1 - d / range) * this.avoidanceWeight;
                avoid = add(avoid, scale(away, strength / d));
            }
        }
        desired = normalize(add(desired, avoid));
        const speed = Math.min(this.speed, Math.sqrt(Math.max(0, 2 * this.acceleration * Math.max(0, remaining - this.stoppingDistance))));
        const wanted = scale(desired, speed);
        const delta = sub(wanted, this.velocity);
        const maxDelta = this.acceleration * deltaSeconds;
        this.velocity = length(delta) > maxDelta ? add(this.velocity, scale(normalize(delta), maxDelta)) : wanted;
        this.position = add(this.position, scale(this.velocity, deltaSeconds));
        return [...this.position];
    }
}
function positive(v, name, allowZero = false) { if (!Number.isFinite(v) || (allowZero ? v < 0 : v <= 0))
    throw new RangeError(`${name} must be ${allowZero ? '>= 0' : '> 0'}`); return v; }
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const normalize = (a) => { const n = length(a); return n > 1e-8 ? scale(a, 1 / n) : [0, 0, 0]; };
