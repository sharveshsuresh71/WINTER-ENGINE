export class AudioCueRouter {
    constructor(sink, config, random = Math.random) {
        this.sink = sink;
        this.config = config;
        this.random = random;
        this.sinceFootstep = Infinity;
    }
    /** Advance time so footstep spacing is measured in game time. */
    tick(dt) {
        this.sinceFootstep += Math.max(0, dt);
    }
    /** Returns true if a sound was played. */
    handle(event) {
        const variation = this.config.pitchVariation ?? 0;
        const rate = variation > 0 ? 1 + (this.random() * 2 - 1) * variation : 1;
        if (event.type === 'footstep') {
            const interval = this.config.footstepInterval ?? 0.3;
            if (this.sinceFootstep < interval)
                return false;
            const id = this.config.sounds[event.surface ? `footstep:${event.surface}` : 'footstep'] ?? this.config.sounds['footstep'];
            if (!id)
                return false;
            this.sinceFootstep = 0;
            this.sink.play(id, { volume: 0.6, rate });
            return true;
        }
        if (event.type === 'land') {
            const id = this.config.sounds['land'];
            if (!id)
                return false;
            this.sink.play(id, { volume: Math.min(1, 0.3 + event.impact * 0.1), rate });
            return true;
        }
        if (event.type === 'hit') {
            const id = this.config.sounds[event.heavy ? 'hit:heavy' : 'hit'] ?? this.config.sounds['hit'];
            if (!id)
                return false;
            this.sink.play(id, { volume: event.heavy ? 1 : 0.8, rate });
            return true;
        }
        const id = this.config.sounds[event.type];
        if (!id)
            return false;
        this.sink.play(id, { volume: 0.8, rate });
        return true;
    }
}
