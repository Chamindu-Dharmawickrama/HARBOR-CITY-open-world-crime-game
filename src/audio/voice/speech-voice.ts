import { Rng } from '../../core/rng';

/** How a line is heard. */
export interface SpeakOptions {
  /** Context time the clip starts. */
  readonly at: number;
  readonly gain: number;
  /** Through a phone: the telephone band and a little grit (the speaker is not here). */
  readonly phone: boolean;
  /** Through a closed car trunk: only the low end gets out. */
  readonly muffled?: boolean;
  /** Car-cabin reflections, 0..1 (both of you inside a vehicle). */
  readonly cabin: number;
  /** Send into the mixer's world reverb, 0..1 (talking outdoors). */
  readonly reverb: number;
}

/** Dialogue EQ, compression and treatments. */
export const SPEECH_TUNING = {
  /** Rumble cut and a presence lift that keeps words above engines and the city bed. */
  highpass: 90,
  presenceHz: 3000,
  presenceDb: 2.5,
  /** Telephone band. */
  phoneLow: 320,
  phoneHigh: 3300,
  phoneMidHz: 1700,
  phoneMidDb: 5,
  phoneLevel: 0.85,
  /** Trunk: low-pass and make-up level. */
  muffledHz: 620,
  muffledLevel: 1.5,
  cabinLevel: 0.35,
  /** Fade in / out of a line (s). */
  fadeIn: 0.008,
  fadeOut: 0.03,
} as const;

/** A short, dark car-cabin response: a few close reflections and a 40 ms tail. */
function cabinImpulse(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.round(rate * 0.16);
  const buffer = ctx.createBuffer(2, length, rate);
  const rng = new Rng(0x5ca1ab1e);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      low += 0.35 * (rng.range(-1, 1) - low);
      data[i] = low * Math.exp(-t / 0.04);
    }
    for (const [ms, level] of [
      [2.1, 0.9],
      [3.7, 0.7],
      [5.3 + ch * 0.6, 0.55],
      [8.2 - ch * 0.4, 0.4],
    ] as const)
      data[Math.round((ms / 1000) * rate)] += level;
  }
  return buffer;
}

/** Gentle saturation for the phone voice. */
function softClip(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(1.8 * x) / Math.tanh(1.8);
  }
  return curve;
}

/**
 * The story dialogue voice: plays rendered clips, one line at a time. A line goes through either
 * the clean dialogue chain (rumble cut, presence lift) or the telephone chain, then a compressor;
 * cabin reflections and the world reverb are sends after it. Pausing the game stops the line
 * and resuming plays on from the same word (the subtitles wait on the paused sim clock too).
 */
export class SpeechVoice {
  private readonly direct: GainNode;
  private readonly phoneIn: GainNode;
  private readonly muffledIn: GainNode;
  private readonly cabinSend: GainNode;
  private readonly reverbSend: GainNode;
  private readonly input: GainNode;
  private source: AudioBufferSourceNode | null = null;
  private lineGain: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private options: SpeakOptions | null = null;
  /** Context time at which the clip's first sample plays. */
  private startedAt = 0;
  private endTime = 0;
  /** Clip position (s) while paused; null when not paused. Negative: the line had not started. */
  private pausedAt: number | null = null;
  lastSpeaker = '';
  /** Lines started and seconds of speech scheduled since boot (probe). */
  lines = 0;
  seconds = 0;
  phone = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    output: AudioNode,
    reverb: AudioNode | null,
  ) {
    const T = SPEECH_TUNING;
    this.input = new GainNode(ctx, { gain: 1 });
    this.direct = new GainNode(ctx, { gain: 1 });
    this.phoneIn = new GainNode(ctx, { gain: 0 });
    const compressor = new DynamicsCompressorNode(ctx, {
      threshold: -22,
      knee: 8,
      ratio: 3,
      attack: 0.004,
      release: 0.14,
    });
    const makeup = new GainNode(ctx, { gain: 1.25 });
    const highpass = new BiquadFilterNode(ctx, { type: 'highpass', frequency: T.highpass, Q: 0.7 });
    const presence = new BiquadFilterNode(ctx, {
      type: 'peaking',
      frequency: T.presenceHz,
      Q: 0.9,
      gain: T.presenceDb,
    });
    this.input.connect(this.direct).connect(highpass).connect(presence).connect(compressor);
    const phoneLow = new BiquadFilterNode(ctx, { type: 'highpass', frequency: T.phoneLow, Q: 0.9 });
    const phoneHigh = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: T.phoneHigh, Q: 0.9 });
    const phoneMid = new BiquadFilterNode(ctx, {
      type: 'peaking',
      frequency: T.phoneMidHz,
      Q: 1.1,
      gain: T.phoneMidDb,
    });
    const grit = new WaveShaperNode(ctx, { curve: softClip(), oversample: '2x' });
    const phoneLevel = new GainNode(ctx, { gain: T.phoneLevel });
    this.input.connect(this.phoneIn).connect(phoneLow).connect(phoneHigh).connect(phoneMid).connect(grit);
    grit.connect(phoneLevel).connect(compressor);
    this.muffledIn = new GainNode(ctx, { gain: 0 });
    const lid = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: T.muffledHz, Q: 0.8 });
    const lid2 = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: T.muffledHz * 1.6, Q: 0.5 });
    const boom = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 130, Q: 0.7 });
    const muffledLevel = new GainNode(ctx, { gain: T.muffledLevel });
    this.input.connect(this.muffledIn).connect(boom).connect(lid).connect(lid2).connect(muffledLevel);
    muffledLevel.connect(compressor);
    compressor.connect(makeup).connect(output);
    this.cabinSend = new GainNode(ctx, { gain: 0 });
    const cabin = new ConvolverNode(ctx, { buffer: cabinImpulse(ctx) });
    makeup.connect(this.cabinSend).connect(cabin).connect(output);
    this.reverbSend = new GainNode(ctx, { gain: 0 });
    if (reverb) makeup.connect(this.reverbSend).connect(reverb);
  }

  /** A line is playing, waiting to start, or paused. */
  get speaking(): boolean {
    return this.pausedAt !== null || (this.source !== null && this.ctx.currentTime < this.endTime);
  }

  /** Speaker of the line being spoken ('' when silent). */
  get speaker(): string {
    return this.speaking ? this.lastSpeaker : '';
  }

  /** Speaks `buffer` with `options`; cuts any line in progress. */
  speak(buffer: AudioBuffer, speaker: string, options: SpeakOptions): void {
    this.stop(options.at);
    this.lastSpeaker = speaker;
    this.lines++;
    this.seconds += buffer.duration;
    this.phone = options.phone;
    this.buffer = buffer;
    this.options = options;
    this.pausedAt = null;
    this.play(options.at, 0);
  }

  /** Silences the line from `at` (fades out quickly). */
  stop(at = this.ctx.currentTime): void {
    this.pausedAt = null;
    this.release(Math.max(this.ctx.currentTime, at));
    this.buffer = null;
    this.options = null;
    this.endTime = Math.min(this.endTime, at);
  }

  /** The game paused: the line stops where it is. */
  pause(): void {
    if (!this.source || this.pausedAt !== null || !this.buffer) return;
    // Stop the source but keep the clip and its options: resume() plays on from `pausedAt`.
    const now = this.ctx.currentTime;
    const position = now - this.startedAt;
    if (position >= this.buffer.duration) return;
    this.pausedAt = position;
    this.release(now);
  }

  /** The game resumed: the line plays on from where it stopped. */
  resume(): void {
    const position = this.pausedAt;
    if (position === null || !this.buffer) return;
    this.pausedAt = null;
    const now = this.ctx.currentTime + 0.02;
    if (position < 0) this.play(now - position, 0);
    else this.play(now, position);
  }

  private play(at: number, offset: number): void {
    const buffer = this.buffer;
    const o = this.options;
    if (!buffer || !o) return;
    const T = SPEECH_TUNING;
    const source = new AudioBufferSourceNode(this.ctx, { buffer });
    const gain = new GainNode(this.ctx, { gain: 0 });
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(o.gain, at + T.fadeIn);
    source.connect(gain).connect(this.input);
    const muffled = o.muffled === true;
    this.direct.gain.setValueAtTime(o.phone || muffled ? 0 : 1, at);
    this.phoneIn.gain.setValueAtTime(o.phone && !muffled ? 1 : 0, at);
    this.muffledIn.gain.setValueAtTime(muffled ? 1 : 0, at);
    this.cabinSend.gain.setValueAtTime(o.cabin * T.cabinLevel, at);
    this.reverbSend.gain.setValueAtTime(o.reverb, at);
    source.start(at, offset);
    source.onended = () => {
      if (this.source === source) {
        this.source = null;
        this.lineGain = null;
      }
      source.disconnect();
      gain.disconnect();
    };
    this.source = source;
    this.lineGain = gain;
    this.startedAt = at - offset;
    this.endTime = this.startedAt + buffer.duration;
  }

  /** Fades the playing source out from `t` and lets it end. */
  private release(t: number): void {
    const source = this.source;
    const gain = this.lineGain;
    if (!source || !gain) return;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0, t, SPEECH_TUNING.fadeOut / 3);
    try {
      source.stop(t + SPEECH_TUNING.fadeOut * 2);
    } catch {
      // Already stopped.
    }
    this.source = null;
    this.lineGain = null;
  }
}
