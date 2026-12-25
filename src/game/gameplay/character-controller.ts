// Gameplay character controller: turns player intent into motion through CharacterMotor.
// Pure functions over plain state, so the same code runs in tests and in the engine loop.
import { CharacterMotor, type CharacterMotorOptions, type MotorQuery, type MotorVec3 } from '../runtime/character-motor.js';
import { profiler } from '../../engine/profiler.js';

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

export function createControllerState(position: MotorVec3): ControllerState {
  return { position: [...position] as MotorVec3, velocity: [0, 0, 0], grounded: false, groundNormal: [0, 1, 0], blocked: false };
}

/**
 * Camera-relative move direction. yaw = 0 faces -Z (the engine's forward convention).
 * Returns a vector with length <= 1; diagonal input is normalised so it is not faster.
 */
export function moveDirection(input: Pick<ControllerInput, 'moveX' | 'moveZ'>, yaw: number): [number, number] {
  let x = input.moveX, z = input.moveZ;
  const mag = Math.hypot(x, z);
  if (mag > 1) { x /= mag; z /= mag; }
  const fx = Math.sin(yaw), fz = -Math.cos(yaw); // forward
  const rx = Math.cos(yaw), rz = Math.sin(yaw);  // right
  return [rx * x + fx * z, rz * x + fz * z];
}

/** Advance the controller by dt seconds. Ground and walls are resolved by CharacterMotor. */
export function stepController(
  state: ControllerState,
  input: ControllerInput,
  yaw: number,
  dt: number,
  query: MotorQuery,
  config: ControllerConfig,
): ControllerState {
  if (!(dt > 0)) return state;
  profiler.begin("character_step");
  const motor = new CharacterMotor(config.motor);
  const speed = input.sprint ? config.sprintSpeed : config.walkSpeed;
  const [dx, dz] = moveDirection(input, yaw);

  let vy = state.velocity[1];
  if (input.jump && state.grounded && vy <= 0) vy = config.jumpSpeed;
  vy = Math.max(-config.terminalSpeed, vy - config.gravity * dt);

  const displacement: MotorVec3 = [dx * speed * dt, vy * dt, dz * speed * dt];
  // While rising, do not snap to the floor: that would cancel the jump in the same frame.
  const result = motor.move(state.position, displacement, query, vy <= 0);

  // Grounded and falling: clear vertical velocity so gravity does not build up on the floor.
  if (result.grounded && vy <= 0) vy = 0;
  // Vertical velocity is the integrated value, not the snapped position delta: a floor snap
  // would otherwise look like a huge fall speed and be fed back into the next frame.
  const inv = 1 / dt;
  const resultState: ControllerState = {
    position: result.position,
    velocity: [
      (result.position[0] - state.position[0]) * inv,
      result.grounded ? 0 : vy,
      (result.position[2] - state.position[2]) * inv,
    ],
    grounded: result.grounded,
    groundNormal: result.groundNormal,
    blocked: result.blocked,
  };
  profiler.end("character_step");
  return resultState;
}
