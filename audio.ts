// Web Audio asset and voice manager. Works with a real AudioContext in a browser, and with an
// OfflineAudioContext for rendering tests (the same graph is built either way).
//
// Not supported: spatial (3D) audio. There is no PannerNode or listener placement here.

export interface PlayOptions {
  /** Linear gain for this voice, finite and >= 0. Default 1. */
  volume?: number;
  loop?: boolean;
  /** Playback rate, finite and > 0. Default 1. */
  rate?: number;
}

type AudioContextLike = BaseAudioContext & { close?: () => Promise<void>; resume?: () => Promise<void>; state?: string };

export class AudioEngine {
  private readonly context: AudioContextLike;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly voices = new Set<AudioBufferSourceNode>();
  private readonly master: GainNode;
  private disposed = false;

  constructor(context?: AudioContextLike) {
    const Ctx = (globalThis as { AudioContext?: new () => AudioContextLike }).AudioContext;
    if (!context && !Ctx) throw new Error('Web Audio API is unavailable');
    this.context = context ?? new Ctx!();
    this.master = this.context.createGain();
    this.master.connect(this.context.destination);
  }

  /** Number of voices currently playing. */
  get activeVoices(): number { return this.voices.size; }
  get isDisposed(): boolean { return this.disposed; }

  /** Decodes an audio file (WAV, MP3, OGG, etc. as the browser supports) and stores it under `id`. */
  async load(id: string, data: ArrayBuffer): Promise<AudioBuffer> {
    this.assertLive();
    if (!id) throw new RangeError('audio asset id must be a non-empty string');
    if (!(data instanceof ArrayBuffer) || data.byteLength === 0) throw new RangeError(`audio asset "${id}" has no data`);
    let buffer: AudioBuffer;
    try {
      buffer = await this.context.decodeAudioData(data.slice(0));
    } catch (err) {
      throw new Error(`could not decode audio asset "${id}": ${(err as Error).message}`);
    }
    this.buffers.set(id, buffer);
    return buffer;
  }

  has(id: string): boolean { return this.buffers.has(id); }

  /** Starts a voice for an asset loaded with load(). */
  play(id: string, options: PlayOptions = {}): AudioBufferSourceNode {
    this.assertLive();
    const buffer = this.buffers.get(id);
    if (!buffer) throw new Error(`Audio asset not loaded: ${id}`);
    const volume = options.volume ?? 1;
    const rate = options.rate ?? 1;
    if (!Number.isFinite(volume) || volume < 0) throw new RangeError(`volume must be a finite number >= 0, got ${String(volume)}`);
    if (!Number.isFinite(rate) || rate <= 0) throw new RangeError(`rate must be a finite number > 0, got ${String(rate)}`);

    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    source.loop = options.loop ?? false;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(this.master);
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    this.voices.add(source);
    source.start();
    return source;
  }

  /** Stops every playing voice. Each voice's onended cleanup removes it from the set. */
  stopAll(): void {
    for (const voice of [...this.voices]) {
      try { voice.stop(); } catch { /* already stopped */ }
    }
    this.voices.clear();
  }

  /** Master volume, clamped to [0, 1]. Non-finite values are rejected. */
  setVolume(value: number): void {
    this.assertLive();
    if (!Number.isFinite(value)) throw new RangeError(`master volume must be finite, got ${String(value)}`);
    this.master.gain.value = Math.max(0, Math.min(1, value));
  }

  get masterVolume(): number { return this.master.gain.value; }

  async resume(): Promise<void> {
    this.assertLive();
    if (this.context.state === 'suspended' && this.context.resume) await this.context.resume();
  }

  /** Releases every voice, buffer and node. Safe to call twice. Offline contexts cannot be closed. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopAll();
    this.master.disconnect();
    this.buffers.clear();
    if (typeof this.context.close === 'function') void this.context.close().catch(() => undefined);
  }

  private assertLive(): void {
    if (this.disposed) throw new Error('AudioEngine is disposed');
  }
}
