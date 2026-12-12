import type { Rng } from '../../core/rng';
import { Biquad, fadeEdges, normalize, OnePole, WhiteNoise } from '../synth/dsp';

/** Drum kit characters: punchy (gated 80s), dusty (lo-fi), dub (deep and roomy). */
export const DRUM_KITS = ['punchy', 'dusty', 'dub'] as const;
export type DrumKitKind = (typeof DRUM_KITS)[number];

export const DRUM_VOICES = ['kick', 'snare', 'hat', 'openHat', 'perc'] as const;
export type DrumVoice = (typeof DRUM_VOICES)[number];

function buffer(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.ceil(seconds * sampleRate));
}

function kick(
  sampleRate: number,
  rng: Rng,
  top: number,
  bottom: number,
  decay: number,
  click: number,
): Float32Array {
  const out = buffer(decay * 5, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    phase += (2 * Math.PI * (bottom + (top - bottom) * Math.exp(-t / 0.035))) / sampleRate;
    out[i] = Math.sin(phase) * Math.exp(-t / decay) + noise.next() * click * Math.exp(-t / 0.0015);
  }
  return out;
}

function snare(
  sampleRate: number,
  rng: Rng,
  tone: number,
  noiseHz: number,
  decay: number,
  gate: number,
): Float32Array {
  const out = buffer(Math.max(decay * 5, gate + 0.02), sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const band = new Biquad('bandpass', noiseHz, 0.7, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const g = gate > 0 ? (t < gate ? 1 : Math.exp(-(t - gate) / 0.006)) : 1;
    out[i] =
      (Math.sin(2 * Math.PI * tone * t) * Math.exp(-t / 0.03) * 0.8 +
        band.process(noise.next()) * Math.exp(-t / decay) * 2.2) *
      g;
  }
  return out;
}

function hat(sampleRate: number, rng: Rng, hz: number, decay: number, attack = 0): Float32Array {
  const out = buffer(decay * 6 + attack, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const hp = new Biquad('highpass', hz, 0.8, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const env =
      attack > 0
        ? Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay)
        : Math.exp(-t / decay);
    out[i] = hp.process(noise.next()) * env;
  }
  return out;
}

function clap(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.35, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const band = new Biquad('bandpass', 1300, 1.1, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    let env = Math.exp(-t / 0.07) * 0.6;
    for (const at of [0, 0.011, 0.022]) if (t >= at) env += Math.exp(-(t - at) / 0.004);
    out[i] = band.process(noise.next()) * env;
  }
  return out;
}

function rim(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.12, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const band = new Biquad('bandpass', 1750, 4, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    out[i] =
      band.process(noise.next()) * Math.exp(-t / 0.006) * 3 +
      Math.sin(2 * Math.PI * 420 * t) * Math.exp(-t / 0.012);
  }
  return out;
}

/** A dub snare: snare into a short spring-like feedback echo. */
function springSnare(sampleRate: number, rng: Rng): Float32Array {
  const dry = snare(sampleRate, rng, 200, 1900, 0.07, 0);
  const out = buffer(1.2, sampleRate);
  out.set(dry.subarray(0, Math.min(dry.length, out.length)));
  const delay = Math.floor(0.031 * sampleRate);
  const lp = new OnePole(2500, sampleRate);
  for (let i = delay; i < out.length; i++) out[i] += lp.process(out[i - delay]) * 0.62;
  return out;
}

/** Renders one drum voice of a kit (normalised, click-free). */
export function renderDrum(kit: DrumKitKind, voice: DrumVoice, sampleRate: number, rng: Rng): Float32Array {
  let out: Float32Array;
  switch (kit) {
    case 'punchy':
      out =
        voice === 'kick'
          ? kick(sampleRate, rng, 160, 46, 0.14, 0.5)
          : voice === 'snare'
            ? snare(sampleRate, rng, 190, 1800, 0.12, 0.24)
            : voice === 'hat'
              ? hat(sampleRate, rng, 7000, 0.022)
              : voice === 'openHat'
                ? hat(sampleRate, rng, 6500, 0.16)
                : clap(sampleRate, rng);
      break;
    case 'dusty': {
      out =
        voice === 'kick'
          ? kick(sampleRate, rng, 110, 48, 0.17, 0)
          : voice === 'snare'
            ? snare(sampleRate, rng, 180, 1500, 0.09, 0)
            : voice === 'hat'
              ? hat(sampleRate, rng, 5500, 0.016)
              : voice === 'openHat'
                ? hat(sampleRate, rng, 4800, 0.05, 0.03)
                : rim(sampleRate, rng);
      // Dusty: soften the top end.
      const lp = new OnePole(6000, sampleRate);
      for (let i = 0; i < out.length; i++) out[i] = lp.process(out[i]);
      break;
    }
    case 'dub':
      out =
        voice === 'kick'
          ? kick(sampleRate, rng, 95, 40, 0.28, 0.1)
          : voice === 'snare'
            ? rim(sampleRate, rng)
            : voice === 'hat'
              ? hat(sampleRate, rng, 8000, 0.012)
              : voice === 'openHat'
                ? hat(sampleRate, rng, 7000, 0.12)
                : springSnare(sampleRate, rng);
      break;
  }
  return fadeEdges(normalize(out, voice === 'kick' ? 0.95 : 0.8), sampleRate, 0.0005, 0.01);
}
