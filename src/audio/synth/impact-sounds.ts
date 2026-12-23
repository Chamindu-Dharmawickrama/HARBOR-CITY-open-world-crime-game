import { clamp01 } from '../../core/math';
import type { Rng } from '../../core/rng';
import { addMode, Biquad, fadeEdges, normalize, OnePole, WhiteNoise } from './dsp';

function buffer(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.max(1, Math.ceil(seconds * sampleRate)));
}

/**
 * Modal metal: inharmonic damped modes (car panels, poles) over a crunch transient; heavier
 * hits are lower, longer and rattle with secondary debris hits.
 */
export function renderMetalImpact(sampleRate: number, rng: Rng, size: number): Float32Array {
  const seconds = 0.5 + size * 1.1;
  const out = buffer(seconds, sampleRate);
  const base = 520 / (0.6 + size * 1.6);
  const modes = 10 + Math.round(size * 8);
  for (let k = 0; k < modes; k++) {
    const ratio = k === 0 ? 1 : 1 + k * rng.range(0.55, 1.35) + rng.range(-0.2, 0.2);
    addMode(
      out,
      sampleRate,
      0,
      base * ratio,
      rng.range(0.25, 1) / (1 + k * 0.25),
      rng.range(0.04, 0.22) * (0.6 + size),
      rng.range(0, 6.28),
    );
  }
  // Debris rattle for heavy hits.
  const hits = Math.round(size * 6);
  for (let h = 0; h < hits; h++) {
    const at = Math.floor(rng.range(0.04, seconds * 0.7) * sampleRate);
    addMode(out, sampleRate, at, base * rng.range(2, 6), rng.range(0.1, 0.35), rng.range(0.02, 0.06));
  }
  const noise = new WhiteNoise(rng.nextU32());
  const crunch = new OnePole(2500 + 2000 * (1 - size), sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    out[i] += crunch.process(noise.next()) * Math.exp(-t / (0.015 + 0.04 * size)) * (1.5 + size);
  }
  return fadeEdges(normalize(out, 0.92), sampleRate, 0.0003, 0.05);
}

/** Breaking glass: a crack, then a cascade of tiny bright modal shards thinning over time. */
export function renderGlass(sampleRate: number, rng: Rng, seconds = 0.9): Float32Array {
  const out = buffer(seconds, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const hp = new Biquad('highpass', 3000, 0.7, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    out[i] = hp.process(noise.next()) * Math.exp(-t / 0.01) * 1.2;
  }
  const shards = 70;
  for (let s = 0; s < shards; s++) {
    const t = Math.pow(rng.next(), 2.2) * seconds * 0.85;
    const amp = rng.range(0.1, 0.5) * Math.exp(-t / 0.35);
    addMode(
      out,
      sampleRate,
      Math.floor(t * sampleRate),
      rng.range(2800, 9000),
      amp,
      rng.range(0.006, 0.04),
      rng.range(0, 6.28),
    );
    addMode(
      out,
      sampleRate,
      Math.floor(t * sampleRate),
      rng.range(4500, 11000),
      amp * 0.5,
      rng.range(0.004, 0.02),
    );
  }
  return fadeEdges(normalize(out, 0.85), sampleRate);
}

/** A bullet into concrete or asphalt: chip, thud and grit (optionally a ricochet whine). */
export function renderConcreteHit(sampleRate: number, rng: Rng, ricochet: boolean): Float32Array {
  const out = buffer(ricochet ? 0.55 : 0.18, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const chip = new Biquad('bandpass', rng.range(2000, 3200), 1.2, sampleRate);
  const thud = new OnePole(400, sampleRate);
  let phase = 0;
  const from = rng.range(2400, 3400);
  const to = from * rng.range(0.4, 0.6);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    let y = chip.process(w) * Math.exp(-t / 0.006) * 2.5 + thud.process(w) * Math.exp(-t / 0.012) * 2;
    if (rng.chance(0.004 * Math.exp(-t / 0.05))) y += rng.range(-0.4, 0.4);
    if (ricochet && t > 0.012) {
      const u = (t - 0.012) / (out.length / sampleRate);
      const hz = from * Math.pow(to / from, u) * (1 + 0.01 * Math.sin(t * 90));
      phase += (2 * Math.PI * hz) / sampleRate;
      y += Math.sin(phase) * 0.35 * Math.exp(-(t - 0.012) / 0.18) * Math.min(1, (t - 0.012) / 0.01);
    }
    out[i] = y;
  }
  return fadeEdges(normalize(out, 0.85), sampleRate);
}

/** A bullet into a car body: a small bright metal ping. */
export function renderMetalPing(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.35, sampleRate);
  const base = rng.range(900, 1700);
  for (let k = 0; k < 6; k++)
    addMode(out, sampleRate, 0, base * (1 + k * rng.range(0.8, 1.6)), 1 / (1 + k), rng.range(0.03, 0.09));
  const noise = new WhiteNoise(rng.nextU32());
  for (let i = 0; i < out.length; i++) out[i] += noise.next() * Math.exp(-i / sampleRate / 0.003) * 0.8;
  return fadeEdges(normalize(out, 0.85), sampleRate);
}

/** A hit on a body: dull low thud. */
export function renderFleshHit(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.16, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const lp = new OnePole(rng.range(450, 700), sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    out[i] =
      lp.process(noise.next()) * Math.exp(-t / 0.02) * 3 +
      Math.sin(2 * Math.PI * 115 * t) * Math.exp(-t / 0.03);
  }
  return fadeEdges(normalize(out, 0.8), sampleRate);
}

/** A tyre bursting: a sharp bang and a short boom. */
export function renderTyreBurst(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.5, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const lp = new OnePole(900, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    out[i] =
      w * Math.exp(-t / 0.004) * 1.5 +
      lp.process(w) * Math.exp(-t / 0.06) * 3 +
      Math.sin(2 * Math.PI * 70 * t) * Math.exp(-t / 0.08);
  }
  return fadeEdges(normalize(out, 0.92), sampleRate);
}

/** A car door shutting: low body thud plus the latch. */
export function renderDoor(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.4, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const lp = new OnePole(500, sampleRate);
  const latch = new Biquad('bandpass', 3200, 3, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    out[i] =
      Math.sin(2 * Math.PI * 72 * t) * Math.exp(-t / 0.05) +
      lp.process(w) * Math.exp(-t / 0.03) * 1.6 +
      (t > 0.028 ? latch.process(w) * Math.exp(-(t - 0.028) / 0.004) * 1.5 : 0);
  }
  addMode(out, sampleRate, 0, rng.range(380, 460), 0.15, 0.05);
  return fadeEdges(normalize(out, 0.85), sampleRate);
}

/** Someone inside a car trunk kicks the lid: a dull double knock through sheet metal. */
export function renderTrunkThump(sampleRate: number, rng: Rng): Float32Array {
  const out = buffer(0.7, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const lp = new OnePole(260, sampleRate);
  const second = rng.range(0.19, 0.26);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = lp.process(noise.next());
    for (const [at, level] of [
      [0, 1],
      [second, 0.75],
    ] as const) {
      const u = t - at;
      if (u < 0) continue;
      out[i] +=
        level * (Math.sin(2 * Math.PI * 88 * u) * Math.exp(-u / 0.07) + w * Math.exp(-u / 0.03) * 2.2);
    }
  }
  for (const at of [0, second]) addMode(out, sampleRate, at, rng.range(170, 210), 0.3, 0.09);
  return fadeEdges(normalize(out, 0.9), sampleRate);
}

/** A trunk lid: the latch pops and the springs creak open, or it drops shut with a slam. */
export function renderTrunkLid(sampleRate: number, rng: Rng, open: boolean): Float32Array {
  const out = buffer(open ? 0.75 : 0.6, sampleRate);
  const noise = new WhiteNoise(rng.nextU32());
  const latch = new Biquad('bandpass', open ? 2600 : 1900, 2.5, sampleRate);
  const body = new OnePole(open ? 900 : 420, sampleRate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = noise.next();
    if (open) {
      // Click, then a creak whose pitch climbs as the springs lift the lid.
      const creak = clamp01((t - 0.08) / 0.1) * clamp01((0.6 - t) / 0.2);
      phase += (2 * Math.PI * (140 + 190 * t)) / sampleRate;
      out[i] =
        latch.process(w) * Math.exp(-t / 0.006) * 2.4 +
        body.process(w) * Math.exp(-t / 0.05) * 0.5 +
        (Math.sin(phase) + 0.5 * Math.sin(phase * 2.6)) * creak * 0.12;
    } else {
      out[i] =
        Math.sin(2 * Math.PI * 64 * t) * Math.exp(-t / 0.09) * 1.3 +
        body.process(w) * Math.exp(-t / 0.06) * 2 +
        (t > 0.03 ? latch.process(w) * Math.exp(-(t - 0.03) / 0.005) * 1.4 : 0);
    }
  }
  if (!open) addMode(out, sampleRate, 0, rng.range(230, 280), 0.35, 0.12);
  return fadeEdges(normalize(out, open ? 0.6 : 0.95), sampleRate);
}
