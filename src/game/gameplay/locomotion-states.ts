// Locomotion state machine: chooses an animation state from controller output.
// It chooses only the state and fade time; playing the clip is the caller's job (AnimationMixer / CharacterPlayer).
import type { ControllerState } from './character-controller.js';

export type LocomotionState = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'land';

export interface LocomotionConfig {
  walkSpeed: number;
  sprintSpeed: number;
  /** Speed below which the character counts as standing. */
  idleThreshold?: number;
  /** A ground state must hold this long before it switches, to stop flicker at speed boundaries. */
  minStateSeconds?: number;
  landSeconds?: number;
}

export interface LocomotionUpdate {
  state: LocomotionState;
  changed: boolean;
  /** Suggested crossfade length for the clip change. */
  fadeSeconds: number;
}

const DEFAULT_FADE = 0.2;

export class LocomotionMachine {
  private current: LocomotionState = 'idle';
  private held = 0;
  private landTimer = 0;
  private wasGrounded = true;

  constructor(private readonly config: LocomotionConfig) {
    if (!(config.walkSpeed > 0) || !(config.sprintSpeed >= config.walkSpeed)) {
      throw new RangeError('Need 0 < walkSpeed <= sprintSpeed');
    }
  }

  get state(): LocomotionState { return this.current; }

  update(controller: Pick<ControllerState, 'grounded' | 'velocity'>, dt: number): LocomotionUpdate {
    const minHold = this.config.minStateSeconds ?? 0.12;
    const landFor = this.config.landSeconds ?? 0.15;
    this.held += Math.max(0, dt);
    this.landTimer = Math.max(0, this.landTimer - Math.max(0, dt));

    const grounded = controller.grounded;
    let next: LocomotionState;
    if (!grounded) {
      next = controller.velocity[1] > 0.1 ? 'jump' : 'fall';
    } else if (!this.wasGrounded) {
      this.landTimer = landFor; // just touched down: play a short land first
      next = 'land';
    } else if (this.landTimer > 0) {
      next = 'land';
    } else {
      const horizontal = Math.hypot(controller.velocity[0], controller.velocity[2]);
      const idle = this.config.idleThreshold ?? 0.1;
      const runAt = (this.config.walkSpeed + this.config.sprintSpeed) / 2;
      next = horizontal < idle ? 'idle' : horizontal < runAt ? 'walk' : 'run';
    }
    this.wasGrounded = grounded;

    if (next === this.current) return { state: next, changed: false, fadeSeconds: DEFAULT_FADE };

    // Air and landing changes apply at once. Ground-to-ground changes wait out the minimum hold.
    const immediate = next === 'jump' || next === 'fall' || next === 'land';
    if (!immediate && this.held < minHold) return { state: this.current, changed: false, fadeSeconds: DEFAULT_FADE };

    this.current = next;
    this.held = 0;
    return { state: next, changed: true, fadeSeconds: immediate ? 0.1 : DEFAULT_FADE };
  }
}
