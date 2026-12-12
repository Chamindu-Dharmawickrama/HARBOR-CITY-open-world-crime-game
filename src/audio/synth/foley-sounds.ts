import type { Rng } from '../../core/rng';
import { addMode, Biquad, fadeEdges, normalize, OnePole, WhiteNoise } from './dsp';

export const FOOTSTEP_SURFACES = ['hard', 'gravel', 'grass', 'metal', 'water'] as const;
export type FootstepSurface = (typeof FOOTSTEP_SURFACES)[number];

function buffer(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.max(1, Math.ceil(seconds * sampleRate)));
}

/** One footstep on a surface (variants come from the rng). */
export function renderFootstep(surface: FootstepSurface, sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(surface === 'water' ? 0.32 : 0.2, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  switch (surface) {
    case 'hard': {
      const heel = new Biquad('bandpass', rng.range(1500, 2300), 1.3, sampleRate);
      const body = new OnePole(rng.range(500, 800), sampleRate);
      const scuff = new Biquad('bandpass', rng.range(3000, 4500), 0.9, sampleRate);
      const scuffAt = rng.range(0.03, 0.05);
      for (let i = 0; i < out.length; i++) {
        const t = i / sampleRate;
        const w = noise.next();
        out[i] =
          heel.process(w) * Math.exp(-t / 0.004) * 2 +
          body.process(w) * Math.exp(-t / 0.016) * 2.2 +
          (t > scuffAt ? scuff.process(w) * Math.exp(-(t - scuffAt) / 0.02) * 0.35 : 0);
      }
      break;
    }
    case 'gravel': {
      const band = new Biquad('bandpass', rng.range(2500, 4000), 0.8, sampleRate);
      let grain = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / sampleRate;
        if (rng.chance(0.012 * Math.exp(-t / 0.05))) grain = rng.range(0.4, 1);
        out[i] = band.process(noise.next()) * grain * 2 + noise.next() * 0.15 * Math.exp(-t / 0.03);
        grain *= 0.985;
      }
      break;
    }
    case 'grass': {
      const band = new Biquad('bandpass', rng.range(2200, 3600), 0.7, sampleRate);
      const thud = new OnePole(300, sampleRate);
      for (let i = 0; i < out.length; i++) {
        const t = i / sampleRate;
        const w = noise.next();
        const swish = Math.min(1, t / 0.015) * Math.exp(-t / 0.05);
        out[i] = band.process(w) * swish * 0.9 + thud.process(w) * Math.exp(-t / 0.02) * 1.6;
      }
      break;
    }
    case 'metal': {
      const heel = new Biquad('bandpass', 2000, 1.4, sampleRate);
      for (let i = 0; i < out.length; i++) {
        const t = i / sampleRate;
        out[i] = heel.process(noise.next()) * Math.exp(-t / 0.005) * 2;
      }
      for (const hz of [rng.range(520, 640), rng.range(1300, 1600), rng.range(2100, 2500)])
        addMode(out, sampleRate, 0, hz, 0.4, rng.range(0.04, 0.08));
      break;
    }
    case 'water': {
      const band = new Biquad('bandpass', 1100, 0.8, sampleRate);
      let phase = 0;
      const from = rng.range(380, 520);
      for (let i = 0; i < out.length; i++) {
        const t = i / sampleRate;
        const hz = from * (1 + 1.4 * Math.min(1, t / 0.12));
        phase += (2 * Math.PI * hz) / sampleRate;
        out[i] =
          band.process(noise.next()) * Math.exp(-t / 0.05) * 1.6 +
          Math.sin(phase) * 0.35 * Math.exp(-Math.abs(t - 0.06) / 0.03);
      }
      break;
    }
  }
  return fadeEdges(normalize(out, 0.8), sampleRate);
}

/** Landing after a fall: a heavy double footfall with a body thump. */
export function renderLanding(sampleRate: number, rng: Rng): Float32Array {
  const a = renderFootstep('hard', sampleRate, rng);
  const out = buffer(0.35, sampleRate);
  const offset = Math.floor(0.025 * sampleRate);
  for (let i = 0; i < a.length; i++) {
    out[i] += a[i];
    if (i + offset < out.length) out[i + offset] += a[i] * 0.8;
  }
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    out[i] += Math.sin(2 * Math.PI * 58 * t) * Math.exp(-t / 0.06) * 1.2;
  }
  return fadeEdges(normalize(out, 0.9), sampleRate);
}

/** Falling into water: a body splash with bubbles. */
export function renderSplash(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(1.2, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const band = new Biquad('bandpass', 900, 0.6, sampleRate);
  const low = new OnePole(300, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    out[i] = band.process(w) * Math.exp(-t / 0.25) * 2 + low.process(w) * Math.exp(-t / 0.08) * 3;
  }
  for (let b = 0; b < 26; b++) {
    const at = Math.floor(rng.range(0.05, 1) * sampleRate);
    addMode(out, sampleRate, at, rng.range(500, 1400), rng.range(0.05, 0.2), 0.015);
  }
  return fadeEdges(normalize(out, 0.9), sampleRate);
}

/** A starter motor cranking (hotwire): pulsing whine, then the engine catches with a cough. */
export function renderStarter(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(1.1, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const lp = new OnePole(1800, sampleRate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const crank = t < 0.85 ? 0.5 + 0.5 * Math.sin(2 * Math.PI * 8.5 * t) ** 2 : 0;
    phase += (2 * Math.PI * (150 + 40 * Math.sin(2 * Math.PI * 8.5 * t))) / sampleRate;
    let y = (Math.sin(phase) * 0.5 + lp.process(noise.next()) * 0.6) * crank;
    if (t > 0.82) y += lp.process(noise.next()) * 2.5 * Math.exp(-(t - 0.82) / 0.08);
    out[i] = y;
  }
  return fadeEdges(normalize(out, 0.8), sampleRate, 0.01, 0.08);
}

/** Handcuffs closing: two quick metal ratchet clicks. */
export function renderCuffs(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.4, sampleRate);
  for (const at of [0, 0.07, 0.11, 0.24]) {
    for (const hz of [rng.range(2400, 2800), rng.range(4200, 5200)])
      addMode(out, sampleRate, Math.floor(at * sampleRate), hz, 0.6, 0.012);
  }
  return fadeEdges(normalize(out, 0.75), sampleRate);
}
