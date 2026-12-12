import type { AudioBusName } from '../buses';
import type { Mixer } from '../mix/mixer';

/**
 * A looping sound that runs for the whole session (ambience layers, tyre squeal, boat wash,
 * fire): one looping source started once, then only its level, pitch, filter and position move
 * (AudioParam automation, no allocation). Positional loops have a panner; 2D loops a stereo pan.
 */
export class LoopVoice {
  private readonly source: AudioBufferSourceNode;
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly wet: GainNode | null;
  readonly panner: PannerNode | null;
  private readonly startOffset: number;
  private level = 0;
  private started = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    mixer: Mixer,
    buffer: AudioBuffer,
    bus: AudioBusName,
    options: { positional: boolean; pan?: number; offset?: number; wet?: number; filter?: BiquadFilterType },
  ) {
    this.source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    this.filter = new BiquadFilterNode(ctx, {
      type: options.filter ?? 'lowpass',
      frequency: options.filter === 'bandpass' ? 1000 : 20000,
      Q: options.filter === 'bandpass' ? 0.8 : 0.5,
    });
    this.gain = new GainNode(ctx, { gain: 0 });
    this.source.connect(this.filter);
    if (options.positional) {
      this.panner = new PannerNode(ctx, {
        panningModel: 'equalpower',
        distanceModel: 'linear',
        rolloffFactor: 0,
        refDistance: 1,
        maxDistance: 10000,
      });
      this.filter.connect(this.panner).connect(this.gain);
    } else {
      this.panner = null;
      const pan = new StereoPannerNode(ctx, { pan: options.pan ?? 0 });
      this.filter.connect(pan).connect(this.gain);
    }
    this.gain.connect(mixer.input[bus]);
    if (options.wet !== undefined && options.wet > 0) {
      this.wet = new GainNode(ctx, { gain: options.wet });
      this.gain.connect(this.wet).connect(mixer.send[bus]);
    } else this.wet = null;
    this.startOffset = options.offset ?? 0;
  }

  /** Starts the loop (once the context exists; it plays silently until given a level). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.source.start(
      this.ctx.currentTime,
      this.startOffset % Math.max(0.01, this.source.buffer?.duration ?? 1),
    );
  }

  get currentLevel(): number {
    return this.level;
  }

  /** Smoothly moves the level (time constant `tau` s). */
  setLevel(level: number, tau = 0.15): void {
    if (Math.abs(level - this.level) < 1e-4) return;
    this.level = level;
    this.gain.gain.setTargetAtTime(level, this.ctx.currentTime, tau);
  }

  setRate(rate: number, tau = 0.05): void {
    this.source.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, tau);
  }

  setFilter(frequency: number, tau = 0.1): void {
    this.filter.frequency.setTargetAtTime(frequency, this.ctx.currentTime, tau);
  }

  setPosition(x: number, y: number, z: number): void {
    if (!this.panner) return;
    this.panner.positionX.value = x;
    this.panner.positionY.value = y;
    this.panner.positionZ.value = z;
  }
}
