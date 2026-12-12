import { OnePole, WhiteNoise } from '../synth/dsp';

export const REVERB_SPACES = ['street', 'tunnel', 'interior'] as const;
export type ReverbSpace = (typeof REVERB_SPACES)[number];

interface SpaceDef {
  /** Seconds to fall by 60 dB. */
  readonly rt60: number;
  readonly predelay: number;
  /** Discrete early reflections: [seconds, gain]. */
  readonly early: readonly (readonly [number, number])[];
  /** High-frequency damping: the tail's low-pass falls from 9 kHz to this. */
  readonly damping: number;
  /** Repeating flutter echo period (s) and its feedback (0: none). */
  readonly flutter: number;
  readonly flutterGain: number;
}

/** Street (building slap-back), tunnel (long, fluttering tube), interior (short, dense room). */
export const SPACE_DEFS: Readonly<Record<ReverbSpace, SpaceDef>> = {
  street: {
    rt60: 1.5,
    predelay: 0.012,
    early: [
      [0.045, 0.5],
      [0.083, 0.38],
      [0.121, 0.3],
      [0.19, 0.2],
    ],
    damping: 1800,
    flutter: 0,
    flutterGain: 0,
  },
  tunnel: {
    rt60: 3.4,
    predelay: 0.006,
    early: [
      [0.021, 0.6],
      [0.043, 0.45],
    ],
    damping: 2400,
    flutter: 0.044,
    flutterGain: 0.55,
  },
  interior: {
    rt60: 0.65,
    predelay: 0.004,
    early: [
      [0.011, 0.55],
      [0.017, 0.45],
      [0.026, 0.35],
      [0.038, 0.25],
    ],
    damping: 3200,
    flutter: 0,
    flutterGain: 0,
  },
};

/**
 * Procedural stereo impulse response: pre-delay, early reflections, an exponentially decaying
 * noise tail that darkens over time, and (tunnel) a flutter echo. Deterministic per seed.
 */
export function renderImpulseResponse(
  space: ReverbSpace,
  sampleRate: number,
  seed: number,
): [Float32Array, Float32Array] {
  const def = SPACE_DEFS[space];
  const length = Math.ceil((def.predelay + def.rt60 * 1.1) * sampleRate);
  const channels: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)];
  for (let c = 0; c < 2; c++) {
    const out = channels[c];
    const noise = new WhiteNoise((seed ^ (c === 0 ? 0x51ed27 : 0x2c9277b5)) >>> 0);
    const lowpass = new OnePole(9000, sampleRate);
    const start = Math.floor(def.predelay * sampleRate);
    const k = -6.9078 / (def.rt60 * sampleRate);
    for (let i = start; i < length; i++) {
      const t = (i - start) / (length - start);
      if ((i & 63) === 0) lowpass.setCutoff(9000 * Math.pow(def.damping / 9000, Math.sqrt(t)), sampleRate);
      // The tail builds up over the first ~40 ms (diffusion), then decays.
      const build = Math.min(1, (i - start) / (0.04 * sampleRate));
      out[i] = lowpass.process(noise.next()) * Math.exp(k * (i - start)) * (0.35 + 0.65 * build) * 0.6;
    }
    for (const [time, gain] of def.early) {
      const at = start + Math.floor((time + (c === 0 ? 0 : 0.0023)) * sampleRate);
      if (at < length) out[at] += gain * (c === 0 ? 1 : 0.92);
    }
    if (def.flutter > 0) {
      let g = def.flutterGain;
      for (
        let at = start + Math.floor(def.flutter * sampleRate);
        at < length && g > 0.01;
        at += Math.floor(def.flutter * sampleRate)
      ) {
        out[at + (c === 0 ? 0 : 7)] += g;
        g *= def.flutterGain + 0.25;
      }
    }
  }
  return channels;
}
