// Gameplay runtime for the exported player. It connects keyboard input and the camera heading to the
// engine's PlaySession: it splits frame time into fixed steps, converts input to a world direction,
// and counts gameplay events. It takes the session as an argument, so it can be tested with a stub.
import { worldDirection } from "./controls.js";

// The engine's largest allowed step (play-session.ts MAX_STEP_SECONDS). Longer steps can tunnel through floors.
export const MAX_STEP_SECONDS = 0.05;
// A frame longer than this is clamped, so a stalled tab does not run the simulation far ahead.
export const MAX_FRAME_SECONDS = 0.25;

export class GameRuntime {
  constructor(session) {
    this.session = session;
    this.yaw = 0;
    this.landings = 0;
    this.leftGround = 0;
    this.accumulator = 0;
    this.stepsRun = 0;
    this.pendingJump = false;
    this.unsubscribe = session.onEvent((ev) => {
      if (ev.type === "characterLanded") this.landings += 1;
      else if (ev.type === "characterLeftGround") this.leftGround += 1;
    });
  }

  // Heading of the camera, in radians. Movement keys are relative to it.
  setYaw(yaw) {
    this.yaw = yaw;
  }

  get grounded() {
    return this.session.grounded;
  }

  // Simulated position of the player character, or null when the scene has none.
  get characterPosition() {
    const id = this.session.characterEntityId;
    if (id === null || id === undefined) return null;
    const pose = this.session.overrides.get(id);
    return pose ? pose.position : null;
  }

  // Advances the simulation by one frame of `frameSeconds`, in fixed steps. Returns the number of steps run.
  advance(frameSeconds, input = {}) {
    this.accumulator += Math.min(Math.max(0, frameSeconds), MAX_FRAME_SECONDS);
    // A jump is held until a step runs, so a frame too short to step does not lose it.
    this.pendingJump = this.pendingJump || !!input.jump;
    let steps = 0;
    const direction = worldDirection(input.forward ?? 0, input.right ?? 0, this.yaw);
    while (this.accumulator > 0) {
      const dt = Math.min(this.accumulator, MAX_STEP_SECONDS);
      const jump = this.pendingJump;
      this.pendingJump = false;
      this.session.step(dt, { direction, jump });
      this.accumulator -= dt;
      steps += 1;
    }
    this.stepsRun += steps;
    return steps;
  }

  dispose() {
    this.unsubscribe();
    this.accumulator = 0;
    this.pendingJump = false;
  }
}
