// Clip state machine with timed crossfades for one skeleton, built on OzzRuntime.blend.
// Each named state owns a clip and a sampler. `transition` ramps the weight from the current
// state to the target over `duration` seconds; while fading, the pose is the native blend of both.
import type { OzzRuntime, OzzSkeleton, OzzClip, OzzSampler } from './ozz.js';
import { OzzError } from './ozz.js';

interface State { clip: OzzClip; sampler: OzzSampler; }

export class OzzCrossfade {
  private readonly states = new Map<string, State>();
  private current: string | null = null;
  private time = 0;
  private from: { name: string; time: number } | null = null;
  private fadeElapsed = 0;
  private fadeDuration = 0;
  private disposed = false;

  constructor(private readonly runtime: OzzRuntime, private readonly skeleton: OzzSkeleton) {}

  /** Registers a clip under `name`. The clip must come from the same rig as the skeleton. */
  addState(name: string, clip: OzzClip): void {
    this.assertLive();
    if (this.states.has(name)) throw new OzzError(`state "${name}" already exists`);
    this.states.set(name, { clip, sampler: this.runtime.createSampler(this.skeleton, clip) });
  }

  get currentState(): string | null { return this.current; }
  get isFading(): boolean { return this.from !== null; }

  /** Starts `name` immediately (no fade) from time 0. */
  play(name: string): void {
    this.assertLive();
    this.requireState(name);
    this.current = name;
    this.time = 0;
    this.from = null;
  }

  /** Fades from the current state to `name` over `durationSeconds`. Zero duration is an instant switch. */
  transition(name: string, durationSeconds: number): void {
    this.assertLive();
    this.requireState(name);
    if (!(durationSeconds >= 0) || !Number.isFinite(durationSeconds)) throw new RangeError('duration must be finite and >= 0');
    if (this.current === null || durationSeconds === 0) { this.play(name); return; }
    if (name === this.current && this.from === null) return;
    this.from = { name: this.current, time: this.time };
    this.fadeElapsed = 0;
    this.fadeDuration = durationSeconds;
    this.current = name;
    this.time = 0;
  }

  /** Advances the clocks by `dt` seconds. Each state loops on its own clip. */
  update(dt: number): void {
    this.assertLive();
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('dt must be finite and >= 0');
    this.time += dt;
    if (this.from) {
      this.from.time += dt;
      this.fadeElapsed += dt;
      if (this.fadeElapsed >= this.fadeDuration) this.from = null;
    }
  }

  /** Model-space pose (16 floats per joint) for the current state, blended while fading. */
  pose(): Float32Array {
    this.assertLive();
    if (this.current === null) throw new OzzError('no state is playing');
    const to = this.requireState(this.current);
    if (!this.from) return to.sampler.sample(this.time);
    const weight = this.fadeDuration > 0 ? Math.min(1, this.fadeElapsed / this.fadeDuration) : 1;
    const fromState = this.requireState(this.from.name);
    return this.runtime.blend(this.skeleton, [
      { sampler: fromState.sampler, timeSeconds: this.from.time, weight: 1 - weight },
      { sampler: to.sampler, timeSeconds: this.time, weight },
    ]);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.states.values()) s.sampler.dispose();
    this.states.clear();
  }

  private requireState(name: string): State {
    const s = this.states.get(name);
    if (!s) throw new OzzError(`unknown state "${name}"`);
    return s;
  }

  private assertLive(): void {
    if (this.disposed) throw new OzzError('crossfade controller is disposed');
  }
}
