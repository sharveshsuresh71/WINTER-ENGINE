const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v) => Math.hypot(v.x, v.y);
const scale = (v, s) => ({ x: v.x * s, y: v.y * s });
export function normalize(v) {
    const l = len(v);
    return l > 1e-9 ? scale(v, 1 / l) : { x: 0, y: 0 };
}
export function truncate(v, max) {
    const l = len(v);
    return l > max ? scale(v, max / l) : v;
}
export function seek(pos, target, maxSpeed) {
    return scale(normalize(sub(target, pos)), maxSpeed);
}
export function flee(pos, threat, maxSpeed) {
    return scale(normalize(sub(pos, threat)), maxSpeed);
}
/** Seek that slows inside slowRadius and stops at the target. */
export function arrive(pos, target, maxSpeed, slowRadius) {
    const offset = sub(target, pos);
    const d = len(offset);
    if (d < 1e-6)
        return { x: 0, y: 0 };
    const speed = d < slowRadius ? maxSpeed * (d / slowRadius) : maxSpeed;
    return scale(offset, speed / d);
}
/** Aim at where the target will be, given its velocity, using a linear time-to-intercept estimate. */
export function pursue(pos, targetPos, targetVel, maxSpeed) {
    const toTarget = len(sub(targetPos, pos));
    const t = maxSpeed > 1e-9 ? toTarget / maxSpeed : 0;
    return seek(pos, { x: targetPos.x + targetVel.x * t, y: targetPos.y + targetVel.y * t }, maxSpeed);
}
export function evade(pos, threatPos, threatVel, maxSpeed) {
    const toThreat = len(sub(threatPos, pos));
    const t = maxSpeed > 1e-9 ? toThreat / maxSpeed : 0;
    return flee(pos, { x: threatPos.x + threatVel.x * t, y: threatPos.y + threatVel.y * t }, maxSpeed);
}
/**
 * Obstacle avoidance against circles. Looks ahead along the velocity; if the nearest
 * obstacle that would be hit is in the way, steers perpendicular to the obstacle.
 * Returns a zero vector when the path is clear.
 */
export function avoidCircles(pos, vel, circles, lookahead, agentRadius) {
    const speed = len(vel);
    if (speed < 1e-9)
        return { x: 0, y: 0 };
    const dir = scale(vel, 1 / speed);
    let nearest = null;
    let nearestDist = Infinity;
    for (const c of circles) {
        const toC = sub({ x: c.x, y: c.y }, pos);
        const proj = toC.x * dir.x + toC.y * dir.y;
        if (proj < 0 || proj > lookahead + c.r)
            continue;
        const lateral = Math.abs(toC.x * -dir.y + toC.y * dir.x);
        if (lateral > c.r + agentRadius)
            continue;
        if (proj < nearestDist) {
            nearestDist = proj;
            nearest = c;
        }
    }
    if (!nearest)
        return { x: 0, y: 0 };
    // Steer away from the obstacle's side, perpendicular to the heading.
    const toC = sub({ x: nearest.x, y: nearest.y }, pos);
    const side = toC.x * -dir.y + toC.y * dir.x;
    const perp = side >= 0 ? { x: dir.y, y: -dir.x } : { x: -dir.y, y: dir.x };
    return scale(perp, speed);
}
