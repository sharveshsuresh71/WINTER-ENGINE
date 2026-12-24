// Routes gameplay events to sound effects. The sink is an interface, so this runs without a browser
// (in the editor, pass AudioEngine: it has play(id, options)).
export interface SoundSink {
  play(id: string, options?: { volume?: number; rate?: number }): unknown;
}

export type GameplayEvent =
  | { type: 'footstep'; surface?: string }
  | { type: 'jump' }
  | { type: 'land'; impact: number }
  | { type: 'swing' }
  | { type: 'hit'; heavy?: boolean }
  | { type: 'death' };

export interface AudioCueConfig {
  /** Event type (or 'footstep:<surface>') to sound id. Unmapped events are silent. */
  sounds: Partial<Record<string, string>>;
  /** Footsteps closer than this many seconds are dropped. */
  footstepInterval?: number;
  /** Pitch variation applied to footsteps and hits, as a fraction (0.1 = +/-10%). */
  pitchVariation?: number;
}

/** Random source injected for tests. Must return values in [0, 1). */
export type Random = () => number;

export class AudioCueRouter {
  private sinceFootstep = Infinity;

  constructor(private readonly sink: SoundSink, private readonly config: AudioCueConfig, private readonly random: Random = Math.random) {}

  /** Advance time so footstep spacing is measured in game time. */
  tick(dt: number): void {
    this.sinceFootstep += Math.max(0, dt);
  }

  /** Returns true if a sound was played. */
  handle(event: GameplayEvent): boolean {
    const variation = this.config.pitchVariation ?? 0;
    const rate = variation > 0 ? 1 + (this.random() * 2 - 1) * variation : 1;

    if (event.type === 'footstep') {
      const interval = this.config.footstepInterval ?? 0.3;
      if (this.sinceFootstep < interval) return false;
      const id = this.config.sounds[event.surface ? `footstep:${event.surface}` : 'footstep'] ?? this.config.sounds['footstep'];
      if (!id) return false;
      this.sinceFootstep = 0;
      this.sink.play(id, { volume: 0.6, rate });
      return true;
    }

    if (event.type === 'land') {
      const id = this.config.sounds['land'];
      if (!id) return false;
      this.sink.play(id, { volume: Math.min(1, 0.3 + event.impact * 0.1), rate });
      return true;
    }

    if (event.type === 'hit') {
      const id = this.config.sounds[event.heavy ? 'hit:heavy' : 'hit'] ?? this.config.sounds['hit'];
      if (!id) return false;
      this.sink.play(id, { volume: event.heavy ? 1 : 0.8, rate });
      return true;
    }

    const id = this.config.sounds[event.type];
    if (!id) return false;
    this.sink.play(id, { volume: 0.8, rate });
    return true;
  }
}
