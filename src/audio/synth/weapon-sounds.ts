import type { Rng } from '../../core/rng';
import { Biquad, fadeEdges, normalize, OnePole, softClip, WhiteNoise } from './dsp';

/** How a gun sounds (content gives one per weapon). */
export interface GunshotRecipe {
  /** Supersonic crack 0..1 (rifles, snipers). */
  readonly crack: number;
  /** Centre of the muzzle blast body (Hz). */
  readonly body: number;
  /** Low thump 0..1. */
  readonly punch: number;
  /** Tail length (s). */
  readonly tail: number;
  /** Tail brightness (low-pass, Hz). */
  readonly brightness: number;
  /** Mechanical action click 0..1. */
  readonly mech: number;
}

function buffer(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.max(1, Math.ceil(seconds * sampleRate)));
}

/** A gunshot: crack, band-passed muzzle blast, low thump, short outdoor tail, action click. */
export function renderGunshot(r: GunshotRecipe, sampleRate: number, rng: Rng): Float32Array {
  const length = 0.08 + r.tail * 1.4;
  const out = buffer(length, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const bodyHz = r.body * rng.range(0.92, 1.08);
  const bodyBand = new Biquad('bandpass', bodyHz, 0.9, sampleRate);
  const crackHp = new Biquad('highpass', 2500, 0.7, sampleRate);
  const tailLp = new OnePole(r.brightness, sampleRate);
  const clickBand = new Biquad('bandpass', 3800, 2, sampleRate);
  const bodyTau = (0.012 + 0.03 * r.punch) * rng.range(0.9, 1.1);
  const tailTau = r.tail * 0.3;
  let thumpPhase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    const crack = crackHp.process(w) * r.crack * Math.exp(-t / 0.0009) * 2.2;
    const body = bodyBand.process(w) * Math.exp(-t / bodyTau) * 3;
    const thumpHz = 45 + 85 * Math.exp(-t / 0.03);
    thumpPhase += (2 * Math.PI * thumpHz) / sampleRate;
    const thump = Math.sin(thumpPhase) * r.punch * Math.exp(-t / 0.07);
    const tail = tailLp.process(w) * Math.exp(-t / tailTau) * 0.35 * Math.min(1, t / 0.004);
    const click =
      clickBand.process(w) * r.mech * Math.exp(-Math.max(0, t - 0.035) / 0.004) * (t > 0.035 ? 1 : 0) * 0.5;
    out[i] = softClip((crack + body + thump + tail + click) * 1.6);
  }
  return fadeEdges(normalize(out, 0.95), sampleRate, 0.0002, 0.02);
}

/** A blast: crack, deep boom with a falling sub, rumbling tail and debris crackle. */
export function renderExplosion(sampleRate: number, rng: Rng, size = 1): Float32Array {
  const out = buffer(2.8 + size, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const boom = new OnePole(180, sampleRate);
  const boom2 = new OnePole(180, sampleRate);
  const mid = new Biquad('bandpass', 700, 0.7, sampleRate);
  let subPhase = 0;
  let debris = 0;
  const debrisBand = new Biquad('bandpass', 2600, 1.5, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    const crack = w * Math.exp(-t / 0.006) * 1.2;
    const rumble = boom2.process(boom.process(w)) * 9 * Math.exp(-t / (0.45 * size + 0.25));
    const midBlast = mid.process(w) * Math.exp(-t / 0.08) * 1.4;
    const subHz = 22 + 48 * Math.exp(-t / 0.25);
    subPhase += (2 * Math.PI * subHz) / sampleRate;
    const sub = Math.sin(subPhase) * Math.exp(-t / 0.5) * 0.9;
    if (t > 0.15 && t < 2.2 && rng.chance(0.0009 * Math.exp(-t / 0.9))) debris = rng.range(0.2, 0.6);
    const crackle = debrisBand.process(w) * debris;
    debris *= 0.995;
    out[i] = softClip((crack + rumble + midBlast + sub + crackle) * 1.3);
  }
  return fadeEdges(normalize(out, 0.95), sampleRate, 0.0002, 0.2);
}

/** Air movement: band-passed noise sweeping in pitch with a bell envelope (swings, throws). */
export function renderWhoosh(
  sampleRate: number,
  rng: Rng,
  seconds: number,
  fromHz: number,
  toHz: number,
): Float32Array {
  const out = buffer(seconds, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const band = new Biquad('bandpass', fromHz, 1.4, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    if ((i & 31) === 0) band.set('bandpass', fromHz * Math.pow(toHz / fromHz, t), 1.4, sampleRate);
    out[i] = band.process(noise.next()) * Math.sin(Math.PI * t) ** 1.5;
  }
  return fadeEdges(normalize(out, 0.8), sampleRate);
}

/** A body blow: low thud and slap (heavy adds a wooden knock: the bat). */
export function renderPunch(sampleRate: number, rng: Rng, heavy: boolean): Float32Array {
  const out = buffer(0.25, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const slap = new Biquad('bandpass', rng.range(1200, 1800), 1, sampleRate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const hz = 50 + 60 * Math.exp(-t / 0.02);
    phase += (2 * Math.PI * hz) / sampleRate;
    let y = Math.sin(phase) * Math.exp(-t / 0.035) + slap.process(noise.next()) * Math.exp(-t / 0.008) * 1.5;
    if (heavy)
      y +=
        (Math.sin(2 * Math.PI * 310 * t) + 0.6 * Math.sin(2 * Math.PI * 740 * t)) * Math.exp(-t / 0.05) * 0.6;
    out[i] = y;
  }
  return fadeEdges(normalize(out, 0.9), sampleRate);
}
