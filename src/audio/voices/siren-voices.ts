import type { Mixer } from '../mix/mixer';
import {
  airAbsorptionCutoff,
  distanceGain,
  occlusionTarget,
  type OcclusionTarget,
} from '../spatial/attenuation';
import { ratioToCents } from '../spatial/doppler';

/** Audible range of a siren (m). */
export const SIREN_RANGE = 420;

export type SirenMode = 'wail' | 'yelp';

const MODES: Readonly<Record<SirenMode, { lfo: number; depth: number; base: number; wave: OscillatorType }>> =
  {
    wail: { lfo: 0.21, depth: 390, base: 950, wave: 'sine' },
    yelp: { lfo: 3.1, depth: 420, base: 1010, wave: 'triangle' },
  };

class SirenVoice {
  readonly osc: OscillatorNode;
  readonly lfo: OscillatorNode;
  readonly depth: GainNode;
  readonly filter: BiquadFilterNode;
  readonly panner: PannerNode;
  readonly out: GainNode;
  key = -1;
  mode: SirenMode = 'wail';
  /** Last Doppler ratio applied (for the probe). */
  doppler = 1;
  blocked = 0;

  constructor(ctx: AudioContext, mixer: Mixer, wave: PeriodicWave) {
    this.osc = new OscillatorNode(ctx, { periodicWave: wave, frequency: MODES.wail.base });
    this.lfo = new OscillatorNode(ctx, { type: 'sine', frequency: MODES.wail.lfo });
    this.depth = new GainNode(ctx, { gain: MODES.wail.depth });
    this.lfo.connect(this.depth).connect(this.osc.frequency);
    this.filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 20000, Q: 0.5 });
    const body = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1300, Q: 0.8, gain: 6 });
    this.panner = new PannerNode(ctx, {
      panningModel: 'equalpower',
      distanceModel: 'linear',
      rolloffFactor: 0,
      refDistance: 1,
      maxDistance: 10000,
    });
    this.out = new GainNode(ctx, { gain: 0 });
    const wet = new GainNode(ctx, { gain: 0.35 });
    this.osc
      .connect(body)
      .connect(this.filter)
      .connect(this.panner)
      .connect(this.out)
      .connect(mixer.input.vehicles);
    this.out.connect(wet).connect(mixer.send.vehicles);
  }
}

const occluded: OcclusionTarget = { cutoff: 20000, gain: 1 };

/**
 * Siren voices for the nearest few emergency vehicles. PannerNode has no Doppler, so the pitch
 * ratio from the radial velocities (computed by the caller with `dopplerFromMotion`) drives the
 * oscillator's `detune` (which scales the LFO-swept frequency too).
 */
export class SirenVoiceBank {
  private readonly voices: SirenVoice[] = [];
  private started = false;

  constructor(
    private readonly ctx: AudioContext,
    mixer: Mixer,
    count: number,
  ) {
    // A bright, slightly square tone (odd harmonics, rounded).
    const harmonics = 12;
    const real = new Float32Array(harmonics);
    const imag = new Float32Array(harmonics);
    for (let h = 1; h < harmonics; h++) imag[h] = h % 2 === 1 ? 1 / h ** 1.25 : 0.12 / h;
    const wave = ctx.createPeriodicWave(real, imag);
    for (let i = 0; i < count; i++) this.voices.push(new SirenVoice(ctx, mixer, wave));
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      v.osc.start(t);
      v.lfo.start(t);
    }
  }

  get size(): number {
    return this.voices.length;
  }

  keyOf(slot: number): number {
    return this.voices[slot]?.key ?? -1;
  }

  slotOf(key: number): number {
    for (let i = 0; i < this.voices.length; i++) if (this.voices[i].key === key) return i;
    return -1;
  }

  dopplerOf(slot: number): number {
    return this.voices[slot]?.doppler ?? 1;
  }

  modeOf(slot: number): SirenMode {
    return this.voices[slot]?.mode ?? 'wail';
  }

  assign(slot: number, key: number): void {
    const v = this.voices[slot];
    if (!v) return;
    v.key = key;
    v.blocked = 0;
    v.doppler = 1;
  }

  release(slot: number): void {
    const v = this.voices[slot];
    if (!v) return;
    v.key = -1;
    v.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  setMode(slot: number, mode: SirenMode): void {
    const v = this.voices[slot];
    if (!v || v.mode === mode) return;
    v.mode = mode;
    const m = MODES[mode];
    const t = this.ctx.currentTime;
    v.lfo.type = m.wave;
    v.lfo.frequency.setTargetAtTime(m.lfo, t, 0.05);
    v.depth.gain.setTargetAtTime(m.depth, t, 0.05);
    v.osc.frequency.setTargetAtTime(m.base, t, 0.05);
  }

  /** Per frame: position, distance, Doppler ratio and occlusion (0..1 blocked). */
  update(
    slot: number,
    x: number,
    y: number,
    z: number,
    distance: number,
    doppler: number,
    blocked: number,
    dt: number,
  ): void {
    const v = this.voices[slot];
    if (!v || v.key < 0) return;
    const t = this.ctx.currentTime;
    v.blocked += (blocked - v.blocked) * Math.min(1, dt * 6);
    occlusionTarget(v.blocked, occluded);
    v.panner.positionX.value = x;
    v.panner.positionY.value = y;
    v.panner.positionZ.value = z;
    v.out.gain.setTargetAtTime(distanceGain(distance, SIREN_RANGE, 8) * occluded.gain * 0.5, t, 0.05);
    v.filter.frequency.setTargetAtTime(Math.min(airAbsorptionCutoff(distance), occluded.cutoff), t, 0.05);
    v.doppler = doppler;
    v.osc.detune.setTargetAtTime(ratioToCents(doppler), t, 0.04);
  }
}
