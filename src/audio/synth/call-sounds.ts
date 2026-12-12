import type { Rng } from '../../core/rng';
import { Biquad, fadeEdges, normalize, OnePole, softClip, WhiteNoise } from './dsp';

function buffer(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.max(1, Math.ceil(seconds * sampleRate)));
}

/** A songbird phrase: a few fast FM chirps. */
export function renderBird(sampleRate: number, rng: Rng): Float32Array {
  const notes = rng.int(2, 6);
  const out = buffer(0.12 * notes + 0.3, sampleRate);
  let t0 = 0;
  for (let n = 0; n < notes; n++) {
    const length = rng.range(0.04, 0.12);
    const from = rng.range(2400, 5600);
    const to = from * rng.range(0.6, 1.5);
    const trill = rng.chance(0.4) ? rng.range(20, 45) : 0;
    let phase = 0;
    const start = Math.floor(t0 * sampleRate);
    const count = Math.floor(length * sampleRate);
    for (let i = 0; i < count && start + i < out.length; i++) {
      const u = i / count;
      const hz =
        from + (to - from) * u + (trill > 0 ? 300 * Math.sin(2 * Math.PI * trill * (i / sampleRate)) : 0);
      phase += (2 * Math.PI * hz) / sampleRate;
      out[start + i] += Math.sin(phase) * Math.sin(Math.PI * u) ** 2;
    }
    t0 += length + rng.range(0.02, 0.09);
  }
  return fadeEdges(normalize(out, 0.7), sampleRate);
}

/** A gull: a harsh, falling "kee-ow", sometimes repeated. */
export function renderGull(sampleRate: number, rng: Rng): Float32Array {
  const calls = rng.int(1, 4);
  const out = buffer(calls * 0.45 + 0.2, sampleRate);
  const formant = new Biquad('bandpass', 1900, 2.2, sampleRate);
  const formant2 = new Biquad('bandpass', 3300, 3, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  let phase = 0;
  for (let c = 0; c < calls; c++) {
    const start = Math.floor(c * rng.range(0.32, 0.42) * sampleRate);
    const length = Math.floor(rng.range(0.25, 0.38) * sampleRate);
    const from = rng.range(1050, 1300);
    const to = from * rng.range(0.55, 0.7);
    for (let i = 0; i < length && start + i < out.length; i++) {
      const u = i / length;
      const hz = u < 0.25 ? from * (0.85 + 0.6 * u) : from + (to - from) * ((u - 0.25) / 0.75);
      phase += (2 * Math.PI * hz) / sampleRate;
      // Sawtooth-like source with roughness, shaped by formants.
      const saw = ((phase / (2 * Math.PI)) % 1) * 2 - 1 + noise.next() * 0.25;
      const env = Math.min(1, u / 0.08) * (1 - u) ** 0.7;
      out[start + i] += (formant.process(saw) * 2 + formant2.process(saw)) * env;
    }
  }
  return fadeEdges(normalize(out, 0.75), sampleRate);
}

/** A ship's foghorn: a long, low, rich tone with slow attack. */
export function renderFoghorn(sampleRate: number, rng: Rng): Float32Array {
  const seconds = rng.range(2.6, 3.6);
  const out = buffer(seconds + 1.2, sampleRate);
  const hz = rng.range(78, 112);
  const lp = new OnePole(700, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.35) * (t < seconds ? 1 : Math.exp(-(t - seconds) / 0.35));
    let y = 0;
    for (let h = 1; h <= 9; h++) y += Math.sin(2 * Math.PI * hz * h * t * (1 + 0.0007 * h)) / h ** 0.8;
    out[i] = lp.process(softClip(y * 0.8)) * env;
  }
  return fadeEdges(normalize(out, 0.85), sampleRate, 0.01, 0.1);
}

/** A dog barking once or twice. */
export function renderDog(sampleRate: number, rng: Rng): Float32Array {
  const barks = rng.int(1, 3);
  const out = buffer(barks * 0.3 + 0.1, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const f1 = new Biquad('bandpass', rng.range(600, 900), 3, sampleRate);
  const f2 = new Biquad('bandpass', rng.range(1500, 2100), 4, sampleRate);
  let phase = 0;
  for (let b = 0; b < barks; b++) {
    const start = Math.floor(b * 0.28 * sampleRate);
    const length = Math.floor(0.14 * sampleRate);
    const pitch = rng.range(280, 420);
    for (let i = 0; i < length && start + i < out.length; i++) {
      const u = i / length;
      phase += (2 * Math.PI * pitch * (1 + 0.4 * Math.sin(Math.PI * u))) / sampleRate;
      const src = Math.sin(phase) + 0.6 * Math.sin(2 * phase) + noise.next() * 0.5;
      out[start + i] += (f1.process(src) + f2.process(src) * 0.7) * Math.min(1, u / 0.05) * Math.exp(-u * 3);
    }
  }
  return fadeEdges(normalize(out, 0.75), sampleRate);
}

/** Thunder: near = a sharp crack and a long rolling rumble; far = only a dark rumble. */
export function renderThunder(sampleRate: number, rng: Rng, near: boolean): Float32Array {
  const seconds = near ? rng.range(5, 7) : rng.range(4, 6);
  const out = buffer(seconds, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const lp1 = new OnePole(near ? 260 : 140, sampleRate);
  const lp2 = new OnePole(near ? 260 : 140, sampleRate);
  const crackHp = new Biquad('highpass', 900, 0.7, sampleRate);
  // Rolls: a few bumps in the envelope.
  const rolls = Array.from({ length: rng.int(3, 7) }, () => ({
    at: rng.range(0.1, seconds * 0.7),
    width: rng.range(0.3, 1.2),
    gain: rng.range(0.4, 1),
  }));
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    let env = Math.exp(-t / (seconds * 0.35));
    for (const r of rolls) env += r.gain * Math.exp(-(((t - r.at) / r.width) ** 2));
    let y = lp2.process(lp1.process(w)) * 18 * env * Math.min(1, t / (near ? 0.03 : 0.4));
    if (near) y += crackHp.process(w) * Math.exp(-t / 0.08) * 1.8;
    out[i] = softClip(y);
  }
  return fadeEdges(normalize(out, 0.95), sampleRate, 0.002, 0.5);
}

export const HORN_KINDS = ['car', 'truck', 'bike'] as const;
export type HornKind = (typeof HORN_KINDS)[number];

/** A horn honk: two (car), three low (truck) or one high (bike) reedy tones. */
export function renderHorn(kind: HornKind, sampleRate: number, rng: Rng): Float32Array {
  const tones =
    kind === 'car'
      ? [rng.range(395, 430), rng.range(495, 530)]
      : kind === 'truck'
        ? [208, 262, 311]
        : [rng.range(600, 660)];
  const seconds = kind === 'truck' ? 0.9 : kind === 'car' ? 0.42 : 0.3;
  const out = buffer(seconds + 0.06, sampleRate);
  const lp = new OnePole(kind === 'truck' ? 1800 : 3200, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.012) * (t < seconds ? 1 : Math.exp(-(t - seconds) / 0.02));
    let y = 0;
    for (const hz of tones) {
      // Odd harmonics: a squarish, reedy tone.
      for (let h = 1; h <= 9; h += 2) y += Math.sin(2 * Math.PI * hz * h * t) / h;
    }
    out[i] = lp.process(softClip(y * 0.7)) * env;
  }
  return fadeEdges(normalize(out, 0.85), sampleRate);
}
