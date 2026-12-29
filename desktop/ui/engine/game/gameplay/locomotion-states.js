const DEFAULT_FADE = 0.2;
export class LocomotionMachine {
    constructor(config) {
        this.config = config;
        this.current = 'idle';
        this.held = 0;
        this.landTimer = 0;
        this.wasGrounded = true;
        if (!(config.walkSpeed > 0) || !(config.sprintSpeed >= config.walkSpeed)) {
            throw new RangeError('Need 0 < walkSpeed <= sprintSpeed');
        }
    }
    get state() { return this.current; }
    update(controller, dt) {
        const minHold = this.config.minStateSeconds ?? 0.12;
        const landFor = this.config.landSeconds ?? 0.15;
        this.held += Math.max(0, dt);
        this.landTimer = Math.max(0, this.landTimer - Math.max(0, dt));
        const grounded = controller.grounded;
        let next;
        if (!grounded) {
            next = controller.velocity[1] > 0.1 ? 'jump' : 'fall';
        }
        else if (!this.wasGrounded) {
            this.landTimer = landFor; // just touched down: play a short land first
            next = 'land';
        }
        else if (this.landTimer > 0) {
            next = 'land';
        }
        else {
            const horizontal = Math.hypot(controller.velocity[0], controller.velocity[2]);
            const idle = this.config.idleThreshold ?? 0.1;
            const runAt = (this.config.walkSpeed + this.config.sprintSpeed) / 2;
            next = horizontal < idle ? 'idle' : horizontal < runAt ? 'walk' : 'run';
        }
        this.wasGrounded = grounded;
        if (next === this.current)
            return { state: next, changed: false, fadeSeconds: DEFAULT_FADE };
        // Air and landing changes apply at once. Ground-to-ground changes wait out the minimum hold.
        const immediate = next === 'jump' || next === 'fall' || next === 'land';
        if (!immediate && this.held < minHold)
            return { state: this.current, changed: false, fadeSeconds: DEFAULT_FADE };
        this.current = next;
        this.held = 0;
        return { state: next, changed: true, fadeSeconds: immediate ? 0.1 : DEFAULT_FADE };
    }
}
