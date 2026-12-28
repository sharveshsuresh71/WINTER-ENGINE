/**
 * Web Audio asset and voice manager: validated inputs, optional spatial (panned, distance-attenuated)
 * voices, and explicit disposal. Create only in a browser after a user gesture, or with an
 * OfflineAudioContext for rendering tests. The public API is the same as before, plus playAt,
 * setListener and activeVoices.
 */
export type Vec3 = [number, number, number];
export interface PlayOptions { volume?: number; loop?: boolean; rate?: number }
export interface SpatialPlayOptions extends PlayOptions { maxDistance?: number; /** 0 = clear, 1 = fully occluded (low-pass filtered). */ occlusion?: number; /** Per-voice send multiplier for the shared reverb bus. */ reverbSend?: number }

interface Voice { source: AudioBufferSourceNode; gain: GainNode; panner?: PannerNode; filter?: BiquadFilterNode; send?: GainNode }

const MAX_RATE = 16;

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  return value;
}

function vec3(value: unknown, name: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) throw new TypeError(`${name} must be [x, y, z]`);
  return [finiteNumber(value[0], `${name}[0]`), finiteNumber(value[1], `${name}[1]`), finiteNumber(value[2], `${name}[2]`)];
}

export class AudioEngine {
  private readonly context: AudioContext;
  private readonly ownsContext: boolean;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly voices = new Set<Voice>();
  private readonly master: GainNode;
  private readonly reverbDelay: DelayNode;
  private readonly reverbFeedback: GainNode;
  private readonly reverbReturn: GainNode;
  private disposed = false;

  constructor(context?: AudioContext) {
    const Ctx = globalThis.AudioContext;
    if (!context && !Ctx) throw new Error('Web Audio API is unavailable');
    this.ownsContext = !context;
    this.context = context ?? new Ctx!();
    this.master = this.context.createGain();
    this.master.connect(this.context.destination);
    // Lightweight algorithmic room reverb: a short feedback delay network. It is deliberately
    // dependency-free and works in both AudioContext and OfflineAudioContext.
    this.reverbDelay = this.context.createDelay(1.5);
    this.reverbDelay.delayTime.value = 0.047;
    this.reverbFeedback = this.context.createGain();
    this.reverbFeedback.gain.value = 0.28;
    this.reverbReturn = this.context.createGain();
    this.reverbReturn.gain.value = 0;
    this.reverbDelay.connect(this.reverbFeedback);
    this.reverbFeedback.connect(this.reverbDelay);
    this.reverbDelay.connect(this.reverbReturn);
    this.reverbReturn.connect(this.context.destination);
  }

  /** Number of voices that are still playing. */
  get activeVoices(): number { return this.voices.size; }

  private assertLive(): void {
    if (this.disposed) throw new Error('AudioEngine is disposed');
  }

  async load(id: string, data: ArrayBuffer): Promise<AudioBuffer> {
    this.assertLive();
    if (typeof id !== 'string' || id.length === 0) throw new TypeError('audio id must be a non-empty string');
    if (!(data instanceof ArrayBuffer)) throw new TypeError(`audio "${id}" data must be an ArrayBuffer`);
    if (data.byteLength === 0) throw new RangeError(`audio "${id}" has no data`);
    let buffer: AudioBuffer;
    try {
      buffer = await this.context.decodeAudioData(data.slice(0));
    } catch (error) {
      throw new Error(`audio "${id}" could not be decoded: ${(error as Error)?.message ?? String(error)}`);
    }
    this.assertLive();   // the engine may have been disposed while decoding
    this.buffers.set(id, buffer);
    return buffer;
  }

  /** Plays a loaded asset without spatialisation. */
  play(id: string, options: PlayOptions = {}): AudioBufferSourceNode {
    return this.start(id, options, undefined, undefined).source;
  }

  /** Plays a loaded asset at a world position, attenuated by distance from the listener. */
  playAt(id: string, position: Vec3, options: SpatialPlayOptions = {}): AudioBufferSourceNode {
    const at = vec3(position, 'position');
    if (options.maxDistance !== undefined) finiteNumber(options.maxDistance, 'maxDistance');
    return this.start(id, options, at, options.maxDistance).source;
  }

  /** Places the listener. Forward and up default to the usual -Z and +Y. */
  setListener(position: Vec3, forward: Vec3 = [0, 0, -1], up: Vec3 = [0, 1, 0]): void {
    this.assertLive();
    const p = vec3(position, 'position'), f = vec3(forward, 'forward'), u = vec3(up, 'up');
    const l = this.context.listener;
    if (l.positionX) {
      l.positionX.value = p[0]; l.positionY.value = p[1]; l.positionZ.value = p[2];
      l.forwardX.value = f[0]; l.forwardY.value = f[1]; l.forwardZ.value = f[2];
      l.upX.value = u[0]; l.upY.value = u[1]; l.upZ.value = u[2];
    } else {
      l.setPosition(p[0], p[1], p[2]);
      l.setOrientation(f[0], f[1], f[2], u[0], u[1], u[2]);
    }
  }

  private start(id: string, o: SpatialPlayOptions, position: Vec3 | undefined, maxDistance: number | undefined): Voice {
    this.assertLive();
    const buffer = this.buffers.get(id);
    if (!buffer) throw new Error(`Audio asset not loaded: ${id}`);
    const volume = Math.max(0, Math.min(1, finiteNumber(o.volume ?? 1, 'volume')));
    const rate = finiteNumber(o.rate ?? 1, 'rate');
    if (rate <= 0 || rate > MAX_RATE) throw new RangeError(`rate must be in (0, ${MAX_RATE}]`);
    if (o.loop !== undefined && typeof o.loop !== 'boolean') throw new TypeError('loop must be a boolean');

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = o.loop ?? false;
    source.playbackRate.value = rate;
    const gain = this.context.createGain();
    gain.gain.value = volume;
    let filter: BiquadFilterNode | undefined;
    let input: AudioNode = source;
    if (position && o.occlusion !== undefined) {
      const occlusion = finiteNumber(o.occlusion, 'occlusion');
      if (occlusion < 0 || occlusion > 1) throw new RangeError('occlusion must be between 0 and 1');
      filter = this.context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 20000 - occlusion * 19200;
      filter.Q.value = 0.707;
      source.connect(filter);
      input = filter;
    }
    input.connect(gain);

    let panner: PannerNode | undefined;
    let out: AudioNode = gain;
    if (position) {
      panner = this.context.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1;
      panner.rolloffFactor = 1;
      if (maxDistance !== undefined) panner.maxDistance = Math.max(1, maxDistance);
      panner.positionX.value = position[0];
      panner.positionY.value = position[1];
      panner.positionZ.value = position[2];
      gain.connect(panner);
      out = panner;
    }
    out.connect(this.master);
    let send: GainNode | undefined;
    const sendAmount = o.reverbSend ?? 1;
    if (!Number.isFinite(sendAmount) || sendAmount < 0 || sendAmount > 1) throw new RangeError('reverbSend must be between 0 and 1');
    if (sendAmount > 0) {
      send = this.context.createGain();
      send.gain.value = sendAmount;
      out.connect(send);
      send.connect(this.reverbDelay);
    }

    const voice: Voice = { source, gain, panner, filter, send };
    source.onended = () => this.release(voice);
    this.voices.add(voice);
    source.start();
    return voice;
  }

  private release(voice: Voice): void {
    if (!this.voices.delete(voice)) return;
    try { voice.source.disconnect(); } catch { /* already disconnected */ }
    voice.gain.disconnect();
    voice.panner?.disconnect();
    voice.filter?.disconnect();
    voice.send?.disconnect();
  }

  stopAll(): void {
    for (const voice of [...this.voices]) {
      try { voice.source.stop(); } catch { /* not started or already stopped */ }
      this.release(voice);
    }
  }

  setVolume(value: number): void {
    this.assertLive();
    this.master.gain.value = Math.max(0, Math.min(1, finiteNumber(value, 'volume')));
  }

  /** Sets the shared room-reverb return level. 0 is dry; 1 is a pronounced room tail. */
  setReverb(amount: number): void {
    this.assertLive();
    const value = finiteNumber(amount, 'reverb');
    if (value < 0 || value > 1) throw new RangeError('reverb must be between 0 and 1');
    this.reverbReturn.gain.value = value * 0.65;
  }

  async resume(): Promise<void> {
    this.assertLive();
    if (this.context.state === 'suspended') await this.context.resume();
  }

  /** Stops every voice, releases the buffers and, if this engine created its context, closes it. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.stopAll();
    this.master.disconnect();
    this.reverbDelay.disconnect();
    this.reverbFeedback.disconnect();
    this.reverbReturn.disconnect();
    this.buffers.clear();
    this.disposed = true;
    if (this.ownsContext) void this.context.close();
  }
}
