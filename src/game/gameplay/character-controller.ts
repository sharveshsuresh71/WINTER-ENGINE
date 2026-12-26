// Gameplay character controller: turns player intent into motion on the authoritative Jolt
// CharacterVirtual (src/physics/world3d.ts). The legacy CharacterMotor is removed; collision,
// ground, slopes and steps are all handled by the physics world.
import type { CharacterController, Vec3 } from '../../physics/world3d.js';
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
}

/** Snapshot of a controller, the shape the locomotion state machine reads. */
export interface ControllerState {
  position: Vec3;
  velocity: Vec3;
  grounded: boolean;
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

/**
 * Apply one frame of player intent to a Jolt controller. Call once per frame before the world
 * steps. Speed comes from `sprint`, the direction from `yaw`, and a jump request is honoured only
 * while grounded (the controller enforces that).
 */
export function applyControllerInput(
  controller: CharacterController,
  input: ControllerInput,
  yaw: number,
  config: ControllerConfig,
): void {
  profiler.begin('character_input');
  const speed = input.sprint ? config.sprintSpeed : config.walkSpeed;
  const [dx, dz] = moveDirection(input, yaw);
  controller.move([dx, dz], speed);
  if (input.jump) controller.jump();
  profiler.end('character_input');
}

/** Read the controller's state for gameplay code. No physics happens here. */
export function controllerState(controller: CharacterController): ControllerState {
  return {
    position: controller.getPosition(),
    velocity: controller.getVelocity(),
    grounded: controller.isGrounded(),
  };
}
