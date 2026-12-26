// Connects movement to animation: the locomotion state machine reads the physics controller's
// state and chooses a clip; the mixer cross-fades to it and produces a skinned palette.
import { AnimationMixer, buildSkinPalette, type AnimationClip, type Pose, type Skeleton } from './animation.js';
import { LocomotionMachine, type LocomotionConfig, type LocomotionState } from '../gameplay/locomotion-states.js';
import type { ControllerState } from '../gameplay/character-controller.js';

/** Which clip name plays for each locomotion state. Names must exist in the clip map. */
export type ClipMap = Record<LocomotionState, string>;

/** Clip names in assets/characters/UAL/ual.glb (Quaternius Universal Animation Library, CC0). */
export const UAL_CLIP_MAP: ClipMap = {
  idle: 'Rig|Idle_Loop',
  walk: 'Rig|Walk_Loop',
  run: 'Rig|Sprint_Loop',
  jump: 'Rig|Jump_Start',
  fall: 'Rig|Jump_Loop',
  land: 'Rig|Jump_Land',
};

export interface AnimatorFrame {
  state: LocomotionState;
  /** Joint poses (local TRS) after this frame's clip blend. */
  pose: Pose[];
  /** Skin matrices, one per joint: the GPU palette for skinning. */
  palette: Float32Array[];
  /** True on the frame the state changed (a clip change started). */
  changed: boolean;
}

export class CharacterAnimator {
  private readonly mixer: AnimationMixer;
  private readonly machine: LocomotionMachine;
  private state: LocomotionState | null = null;

  constructor(
    private readonly skeleton: Skeleton,
    private readonly clips: ReadonlyMap<string, AnimationClip>,
    private readonly map: ClipMap,
    config: LocomotionConfig,
  ) {
    if (!skeleton || !Array.isArray(skeleton.nodes) || skeleton.nodes.length === 0) {
      throw new RangeError('CharacterAnimator needs a skeleton with at least one joint');
    }
    for (const state of Object.keys(map) as LocomotionState[]) {
      const name = map[state];
      if (!clips.has(name)) throw new RangeError(`missing clip "${name}" for state "${state}"`);
    }
    this.mixer = new AnimationMixer(skeleton);
    this.machine = new LocomotionMachine(config);
  }

  /** Current locomotion state, or null before the first step. */
  get currentState(): LocomotionState | null { return this.state; }

  /**
   * One frame. Pass the controller's state (position, velocity, grounded) and the frame time.
   * The state changes only when movement changes it, so the clip follows the character's motion.
   */
  step(controller: ControllerState, dt: number): AnimatorFrame {
    if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) {
      throw new RangeError(`dt must be a finite number >= 0, got ${String(dt)}`);
    }
    const update = this.machine.update(controller, dt);
    const changed = update.changed || this.state === null;
    if (changed) {
      const clip = this.clips.get(this.map[update.state])!;
      this.mixer.play(clip, this.state === null ? 0 : update.fadeSeconds);
      this.state = update.state;
    }
    const pose = this.mixer.update(dt);
    return { state: update.state, pose, palette: buildSkinPalette(this.skeleton, pose), changed };
  }
}
