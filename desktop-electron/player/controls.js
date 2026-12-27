// Player controls and the follow camera. Pure functions and a small input class: no DOM and no
// engine import, so they can be tested under Node. The direction convention matches the engine's
// cameraRelativeDirection (src/game/runtime/play-session.ts).

export const KEY_ACTIONS = {
  KeyW: "forward", ArrowUp: "forward",
  KeyS: "back", ArrowDown: "back",
  KeyA: "left", ArrowLeft: "left",
  KeyD: "right", ArrowRight: "right",
  Space: "jump",
};

// Keyboard state. A jump is queued on the press (not on each repeat) and taken once by sample().
export class KeyboardInput {
  constructor() {
    this.down = new Set();
    this.jumpQueued = false;
  }

  keyDown(code) {
    if (!(code in KEY_ACTIONS)) return false;
    if (KEY_ACTIONS[code] === "jump" && !this.down.has(code)) this.jumpQueued = true;
    this.down.add(code);
    return true;
  }

  keyUp(code) {
    this.down.delete(code);
  }

  // Forgets every key. Used when the window loses focus, so a key released elsewhere cannot stay held.
  clear() {
    this.down.clear();
    this.jumpQueued = false;
  }

  // Returns the input for this step: forward and right in -1, 0 or 1, and jump for a single step.
  sample() {
    const has = (action) => [...this.down].some((code) => KEY_ACTIONS[code] === action);
    const jump = this.jumpQueued;
    this.jumpQueued = false;
    return {
      forward: (has("forward") ? 1 : 0) - (has("back") ? 1 : 0),
      right: (has("right") ? 1 : 0) - (has("left") ? 1 : 0),
      jump,
    };
  }
}

// World-space horizontal direction [x, z] for a camera at `yaw` (radians). Forward points away from the camera.
export function worldDirection(forward, right, yaw) {
  const fwd = [-Math.sin(yaw), -Math.cos(yaw)];
  const rgt = [Math.cos(yaw), -Math.sin(yaw)];
  return [fwd[0] * forward + rgt[0] * right, fwd[1] * forward + rgt[1] * right];
}

// Camera position on a sphere of `distance` around `target`, looking at it.
export function orbitPosition(target, yaw, pitch, distance) {
  return [
    target[0] + distance * Math.cos(pitch) * Math.sin(yaw),
    target[1] + distance * Math.sin(pitch),
    target[2] + distance * Math.cos(pitch) * Math.cos(yaw),
  ];
}

// Moves `current` toward `target` by an exponential ease. `rate` is per second, so the result does not
// depend on the frame rate. A rate of 0 keeps the current value.
export function smoothFollow(current, target, rate, dt) {
  const k = 1 - Math.exp(-Math.max(0, rate) * Math.max(0, dt));
  return current.map((c, i) => c + (target[i] - c) * k);
}
