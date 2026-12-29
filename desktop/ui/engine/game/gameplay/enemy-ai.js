// Enemy AI: patrol / chase / attack finite state machine built on the steering behaviours in ../ai/steering.ts.
// Works in 2D (x, z on the ground plane). Line of sight is supplied by the caller (for example a physics raycast).
import { arrive, avoidCircles, pursue, truncate } from '../ai/steering.js';
export class EnemyAI {
    constructor(config) {
        this.config = config;
        this.state = 'patrol';
        this.waypoint = 0;
        this.cooldown = 0;
        if (config.patrolPoints.length === 0)
            throw new RangeError('Enemy needs at least one patrol point');
        if (!(config.loseRange > config.detectRange))
            throw new RangeError('loseRange must exceed detectRange');
        if (!(config.attackRange < config.detectRange))
            throw new RangeError('attackRange must be inside detectRange');
    }
    update(self, target, canSeeTarget, obstacles, dt) {
        const { maxSpeed, attackRange, attackCooldown, detectRange, loseRange } = this.config;
        this.cooldown = Math.max(0, this.cooldown - Math.max(0, dt));
        const dist = target ? Math.hypot(target.position.x - self.position.x, target.position.y - self.position.y) : Infinity;
        // Transitions. Chasing needs line of sight; the lose range gives hysteresis so the enemy does not flicker.
        if (this.state === 'patrol' || this.state === 'return') {
            if (target && canSeeTarget && dist <= detectRange)
                this.state = dist <= attackRange ? 'attack' : 'chase';
        }
        else if (this.state === 'chase' || this.state === 'attack') {
            if (!target || dist > loseRange || (!canSeeTarget && dist > attackRange)) {
                this.state = 'return';
            }
            else if (dist <= attackRange) {
                this.state = 'attack';
            }
            else {
                this.state = 'chase';
            }
        }
        let desired = { x: 0, y: 0 };
        let attack = false;
        switch (this.state) {
            case 'patrol': {
                desired = this.seekWaypoint(self, maxSpeed);
                break;
            }
            case 'chase': {
                desired = target ? pursue(self.position, target.position, target.velocity, maxSpeed) : { x: 0, y: 0 };
                break;
            }
            case 'attack': {
                // Hold position while in range and turn to face the target by stopping.
                desired = target ? arrive(self.position, target.position, maxSpeed, attackRange) : { x: 0, y: 0 };
                if (this.cooldown <= 0 && target) {
                    attack = true;
                    this.cooldown = attackCooldown;
                }
                break;
            }
            case 'return': {
                // Walk back to the nearest patrol point, then resume patrolling.
                const home = this.nearestPatrolPoint(self.position);
                desired = arrive(self.position, home, maxSpeed, this.config.waypointRadius ?? 0.5);
                if (Math.hypot(home.x - self.position.x, home.y - self.position.y) < (this.config.waypointRadius ?? 0.5)) {
                    this.state = 'patrol';
                    this.waypoint = this.indexOf(home);
                }
                break;
            }
        }
        if (obstacles.length > 0 && (desired.x !== 0 || desired.y !== 0)) {
            const avoid = avoidCircles(self.position, desired, obstacles, this.config.lookahead ?? 2, this.config.agentRadius ?? 0.4);
            desired = { x: desired.x + avoid.x, y: desired.y + avoid.y };
        }
        return { state: this.state, desiredVelocity: truncate(desired, maxSpeed), attack };
    }
    seekWaypoint(self, maxSpeed) {
        const points = this.config.patrolPoints;
        const radius = this.config.waypointRadius ?? 0.5;
        const goal = points[this.waypoint % points.length];
        if (Math.hypot(goal.x - self.position.x, goal.y - self.position.y) < radius) {
            this.waypoint = (this.waypoint + 1) % points.length;
        }
        return arrive(self.position, points[this.waypoint % points.length], maxSpeed, radius * 3);
    }
    nearestPatrolPoint(pos) {
        let best = this.config.patrolPoints[0];
        let bestD = Infinity;
        for (const p of this.config.patrolPoints) {
            const d = Math.hypot(p.x - pos.x, p.y - pos.y);
            if (d < bestD) {
                bestD = d;
                best = p;
            }
        }
        return best;
    }
    indexOf(p) {
        const i = this.config.patrolPoints.indexOf(p);
        return i < 0 ? 0 : i;
    }
}
