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
export declare class LocomotionMachine {
    private readonly config;
    private current;
    private held;
    private landTimer;
    private wasGrounded;
    constructor(config: LocomotionConfig);
    get state(): LocomotionState;
    update(controller: Pick<ControllerState, 'grounded' | 'velocity'>, dt: number): LocomotionUpdate;
}
