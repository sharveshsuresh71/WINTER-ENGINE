import { type CharacterMotorOptions, type MotorQuery, type MotorVec3 } from '../runtime/character-motor.js';
export interface ControllerInput {
    /** Strafe: -1 (left) .. 1 (right). */
    moveX: number;
    /** Forward: -1 (back) .. 1 (forward). */
    moveZ: number;
    jump: boolean;
    sprint: boolean;
}
export interface ControllerConfig {
    walkSpeed: number;
    sprintSpeed: number;
    jumpSpeed: number;
    gravity: number;
    terminalSpeed: number;
    motor: CharacterMotorOptions;
}
export interface ControllerState {
    position: MotorVec3;
    velocity: MotorVec3;
    grounded: boolean;
    groundNormal: MotorVec3;
    blocked: boolean;
}
export declare function createControllerState(position: MotorVec3): ControllerState;
/**
 * Camera-relative move direction. yaw = 0 faces -Z (the engine's forward convention).
 * Returns a vector with length <= 1; diagonal input is normalised so it is not faster.
 */
export declare function moveDirection(input: Pick<ControllerInput, 'moveX' | 'moveZ'>, yaw: number): [number, number];
/** Advance the controller by dt seconds. Ground and walls are resolved by CharacterMotor. */
export declare function stepController(state: ControllerState, input: ControllerInput, yaw: number, dt: number, query: MotorQuery, config: ControllerConfig): ControllerState;
