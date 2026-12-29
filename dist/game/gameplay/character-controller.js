import { profiler } from '../../engine/profiler.js';
/**
 * Camera-relative move direction. yaw = 0 faces -Z (the engine's forward convention).
 * Returns a vector with length <= 1; diagonal input is normalised so it is not faster.
 */
export function moveDirection(input, yaw) {
    let x = input.moveX, z = input.moveZ;
    const mag = Math.hypot(x, z);
    if (mag > 1) {
        x /= mag;
        z /= mag;
    }
    const fx = Math.sin(yaw), fz = -Math.cos(yaw); // forward
    const rx = Math.cos(yaw), rz = Math.sin(yaw); // right
    return [rx * x + fx * z, rz * x + fz * z];
}
/**
 * Apply one frame of player intent to a Jolt controller. Call once per frame before the world
 * steps. Speed comes from `sprint`, the direction from `yaw`, and a jump request is honoured only
 * while grounded (the controller enforces that).
 */
export function applyControllerInput(controller, input, yaw, config) {
    profiler.begin('character_input');
    const speed = input.sprint ? config.sprintSpeed : config.walkSpeed;
    const [dx, dz] = moveDirection(input, yaw);
    controller.move([dx, dz], speed);
    if (input.jump)
        controller.jump();
    profiler.end('character_input');
}
/** Read the controller's state for gameplay code. No physics happens here. */
export function controllerState(controller) {
    return {
        position: controller.getPosition(),
        velocity: controller.getVelocity(),
        grounded: controller.isGrounded(),
    };
}
