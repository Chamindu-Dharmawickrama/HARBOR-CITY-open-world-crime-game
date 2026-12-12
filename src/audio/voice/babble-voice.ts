import type { BabbleLine } from './babble';

/**
 * A formant-synth voice: a glottal pulse oscillator and breath noise through three parallel
 * formant band-passes, plus a band-passed noise source for consonants. The nodes run for the
 * whole session; a line is spoken by scheduling AudioParam automation for its syllables.
 */
export class BabbleVoice {
  private readonly glottis: OscillatorNode;
  private readonly noise: AudioBufferSourceNode;
  private readonly voiced: GainNode;
  private readonly breath: GainNode;
  private readonly formants: BiquadFilterNode[];
  private readonly consonant: BiquadFilterNode;
  private readonly consonantGain: GainNode;
  private readonly amp: GainNode;
  private started = false;
  private endTime = 0;
  /** Speaker of the last line. */
  lastSpeaker = '';
  /** Lines and syllables spoken since boot (probe). */
  lines = 0;
  syllables = 0;

  constructor(
    private readonly ctx: AudioContext,
    output: AudioNode,
    noiseBuffer: AudioBuffer,
    glottalWave: PeriodicWave,
    breathiness: number,
  ) {
    this.glottis = new OscillatorNode(ctx, { periodicWave: glottalWave, frequency: 120 });
    this.noise = new AudioBufferSourceNode(ctx, { buffer: noiseBuffer, loop: true });
    this.voiced = new GainNode(ctx, { gain: 0 });
    this.breath = new GainNode(ctx, { gain: breathiness * 0.25 });
    this.amp = new GainNode(ctx, { gain: 1 });
    const formantGains = [1, 0.7, 0.35];
    this.formants = [700, 1200, 2500].map((frequency, i) => {
      const f = new BiquadFilterNode(ctx, { type: 'bandpass', frequency, Q: 6 + i * 2 });
      const g = new GainNode(ctx, { gain: formantGains[i] * (4 + i * 2) });
      this.voiced.connect(f);
      f.connect(g).connect(this.amp);
      return f;
    });
    this.glottis.connect(this.voiced);
    this.noise.connect(this.breath).connect(this.voiced);
    this.consonant = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 4000, Q: 1.2 });
    this.consonantGain = new GainNode(ctx, { gain: 0 });
    this.noise.connect(this.consonant).connect(this.consonantGain).connect(this.amp);
    this.amp.connect(output);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const t = this.ctx.currentTime;
    this.glottis.start(t);
    this.noise.start(t);
  }

  get speaking(): boolean {
    return this.ctx.currentTime < this.endTime;
  }

  /** Speaker of the line being spoken ('' when silent). */
  get speaker(): string {
    return this.speaking ? this.lastSpeaker : '';
  }

  /** Speaks `line` starting at `at` (context time) at `gain`; cuts any line in progress. */
  speak(line: BabbleLine, speaker: string, at: number, gain = 1): void {
    this.stop(at);
    this.lastSpeaker = speaker;
    this.lines++;
    this.amp.gain.setValueAtTime(gain, at);
    const f0 = this.glottis.frequency;
    const v = this.voiced.gain;
    const c = this.consonantGain.gain;
    for (const s of line.syllables) {
      const ts = at + s.start;
      const tv = ts + s.onset;
      const end = tv + s.vowel;
      switch (s.onsetKind) {
        case 'fricative':
          this.consonant.frequency.setValueAtTime(s.noiseHz, ts);
          c.setTargetAtTime(0.5 * s.amp, ts, 0.01);
          c.setTargetAtTime(0, tv - 0.01, 0.012);
          break;
        case 'plosive':
          this.consonant.frequency.setValueAtTime(s.noiseHz, ts);
          c.setValueAtTime(0, ts);
          c.setValueAtTime(0.7 * s.amp, Math.max(ts, tv - 0.014));
          c.setTargetAtTime(0, tv - 0.004, 0.006);
          break;
        case 'sonorant':
          v.setTargetAtTime(0.3 * s.amp, ts, 0.01);
          this.formants[0].frequency.setTargetAtTime(300, ts, 0.01);
          this.formants[1].frequency.setTargetAtTime(1200, ts, 0.01);
          break;
        case 'none':
          break;
      }
      f0.setValueAtTime(s.f0Start, tv);
      f0.linearRampToValueAtTime(s.f0End, end);
      this.formants[0].frequency.setTargetAtTime(s.f1, tv, 0.015);
      this.formants[1].frequency.setTargetAtTime(s.f2, tv, 0.015);
      this.formants[2].frequency.setTargetAtTime(s.f3, tv, 0.02);
      v.setTargetAtTime(s.amp, tv, 0.012);
      v.setTargetAtTime(0, Math.max(tv, end - 0.025), 0.018);
      this.syllables++;
    }
    this.endTime = at + line.duration + 0.1;
  }

  /** Silences the voice from `at` (cancels scheduled syllables). */
  stop(at = this.ctx.currentTime): void {
    const t = Math.max(this.ctx.currentTime, at);
    for (const param of [
      this.glottis.frequency,
      this.voiced.gain,
      this.consonantGain.gain,
      this.consonant.frequency,
      ...this.formants.map((f) => f.frequency),
    ]) {
      param.cancelScheduledValues(t);
    }
    this.voiced.gain.setTargetAtTime(0, t, 0.02);
    this.consonantGain.gain.setTargetAtTime(0, t, 0.01);
    this.endTime = Math.min(this.endTime, t);
  }
}

/** Glottal pulse spectrum: harmonics falling at about −12 dB/octave. */
export function createGlottalWave(ctx: BaseAudioContext): PeriodicWave {
  const n = 40;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  for (let h = 1; h < n; h++) imag[h] = 1 / h ** 1.9;
  return ctx.createPeriodicWave(real, imag);
}
