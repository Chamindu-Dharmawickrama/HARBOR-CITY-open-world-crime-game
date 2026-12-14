import type { Rng } from '../../core/rng';
import { addMode, Biquad, fadeEdges, normalize, normalizeLoudness, OnePole, WhiteNoise } from './dsp';

/** Ground a footstep sounds on (`wet` = rain-soaked paving). */
export const FOOTSTEP_SURFACES = ['hard', 'gravel', 'grass', 'metal', 'wet'] as const;
export type FootstepSurface = (typeof FOOTSTEP_SURFACES)[number];
/** Walk: the heel lands, then the ball of the foot rolls down. Run: one firm strike and a push-off. */
export const FOOTSTEP_GAITS = ['walk', 'run'] as const;
export type FootstepGait = (typeof FOOTSTEP_GAITS)[number];
/** Shoes: soft rubber soles (trainers) and hard soles (leather, heels). */
export const FOOTSTEP_SOLES = ['soft', 'hard'] as const;
export type FootstepSole = (typeof FOOTSTEP_SOLES)[number];
/** Footstep variants are rendered per shoe; a step set holds the soft ones first, then the hard ones. */
export const FOOTSTEP_VARIANTS_PER_SOLE = 3;

function buffer(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.max(1, Math.ceil(seconds * sampleRate)));
}

/** A noise burst with a linear attack and an exponential decay, band-limited by gentle filters. */
interface Burst {
  /** Start, attack and decay time constant (s). */
  at: number;
  attack: number;
  decay: number;
  level: number;
  /** Pass band (Hz). Low-Q edges: nothing rings, so nothing sounds metallic. */
  lowCut: number;
  highCut: number;
}

function addBurst(out: Float32Array, sr: number, noise: WhiteNoise, b: Burst): void {
  const hp = new Biquad('highpass', b.lowCut, 0.6, sr);
  const lp = new Biquad('lowpass', b.highCut, 0.6, sr);
  const lp2 = new OnePole(b.highCut * 1.5, sr);
  const attack = Math.max(b.attack, 1 / sr);
  const start = Math.max(0, Math.floor(b.at * sr));
  const end = Math.min(out.length, start + Math.ceil((attack + b.decay * 7) * sr));
  for (let i = start; i < end; i++) {
    const t = (i - start) / sr;
    const env = t < attack ? t / attack : Math.exp(-(t - attack) / b.decay);
    out[i] += lp2.process(lp.process(hp.process(noise.next() * env))) * b.level;
  }
}

/** Random micro-impacts (grit, stones, grass blades, droplets) at `rate(t)` grains per second. */
interface Grains {
  from: number;
  to: number;
  rate: (t: number) => number;
  /** Each grain's decay time constant (s). */
  decay: number;
  level: number;
  lowCut: number;
  highCut: number;
}

function addGrains(out: Float32Array, sr: number, noise: WhiteNoise, rng: Rng, g: Grains): void {
  const hp = new Biquad('highpass', g.lowCut, 0.7, sr);
  const lp = new Biquad('lowpass', g.highCut, 0.7, sr);
  const fall = Math.exp(-1 / (g.decay * sr));
  const start = Math.max(0, Math.floor(g.from * sr));
  const last = Math.floor(g.to * sr);
  const end = Math.min(out.length, last + Math.ceil(g.decay * 7 * sr));
  let env = 0;
  for (let i = start; i < end; i++) {
    if (i < last && rng.chance(g.rate(i / sr) / sr)) env += rng.range(0.2, 1);
    out[i] += lp.process(hp.process(noise.next() * env)) * g.level;
    env *= fall;
  }
}

/** A droplet or bubble: a short sine gliding up as it closes. */
function addBlip(
  out: Float32Array,
  sr: number,
  at: number,
  hz: number,
  seconds: number,
  level: number,
): void {
  const start = Math.floor(at * sr);
  const end = Math.min(out.length, start + Math.ceil(seconds * 4 * sr));
  let phase = 0;
  for (let i = Math.max(0, start); i < end; i++) {
    const t = (i - start) / sr;
    phase += (2 * Math.PI * hz * (1 + 0.6 * Math.min(1, t / seconds))) / sr;
    out[i] += Math.sin(phase) * Math.min(1, t / 0.001) * Math.exp(-t / seconds) * level;
  }
}

/** When the parts of one foot meet the ground (s). */
interface Footfall {
  heel: number;
  /** The ball of the foot lands (walk: a separate slap; run: almost with the heel). */
  toe: number;
  /** The toes push off and drag (run). */
  push: number;
}

function footfall(gait: FootstepGait, at: number, rng: Rng): Footfall {
  return gait === 'walk'
    ? { heel: at, toe: at + rng.range(0.055, 0.085), push: at + rng.range(0.13, 0.17) }
    : { heel: at, toe: at + rng.range(0.012, 0.024), push: at + rng.range(0.09, 0.13) };
}

/** How a shoe sounds when it strikes: band top (Hz), slap decay (s) and the hard heel's tick. */
interface Shoe {
  bright: number;
  decay: number;
  tick: number;
}

function shoe(sole: FootstepSole, rng: Rng): Shoe {
  return sole === 'soft'
    ? { bright: rng.range(1900, 2700), decay: rng.range(0.007, 0.0095), tick: 0 }
    : { bright: rng.range(3000, 4200), decay: rng.range(0.0045, 0.0065), tick: rng.range(0.3, 0.45) };
}

/**
 * The foot on firm ground: the body's weight as a low thud, the heel slap, the ball of the foot
 * a moment later and, on hard soles, the heel's crisp edge. `dull` < 1 softens the slaps (water).
 */
function firmImpacts(
  out: Float32Array,
  sr: number,
  noise: WhiteNoise,
  rng: Rng,
  f: Footfall,
  run: boolean,
  s: Shoe,
  dull: number,
): void {
  const heavy = run ? 1.3 : 1;
  addBurst(out, sr, noise, {
    at: f.heel,
    attack: 0.003,
    decay: run ? 0.023 : 0.019,
    level: run ? 2 : 1.7,
    lowCut: 45,
    highCut: rng.range(150, 210),
  });
  addBurst(out, sr, noise, {
    at: f.heel,
    attack: 0.0006,
    decay: s.decay,
    level: heavy,
    lowCut: 110,
    highCut: s.bright * dull,
  });
  addBurst(out, sr, noise, {
    at: f.toe,
    attack: 0.0008,
    decay: s.decay * 0.8,
    level: rng.range(0.4, 0.65) * (run ? 0.8 : 1),
    lowCut: 170,
    highCut: s.bright * 1.2 * dull,
  });
  if (s.tick > 0)
    addBurst(out, sr, noise, {
      at: f.heel,
      attack: 0.0003,
      decay: 0.0014,
      level: s.tick * dull,
      lowCut: 2400,
      highCut: 7000,
    });
}

/** Rubber rolling over the grit on paving, and (running) the toes dragging as they push off. */
function scuff(
  out: Float32Array,
  sr: number,
  noise: WhiteNoise,
  rng: Rng,
  f: Footfall,
  run: boolean,
  level: number,
): void {
  const heel = f.heel;
  addGrains(out, sr, noise, rng, {
    from: heel,
    to: f.toe + (run ? 0.03 : 0.05),
    rate: (t) => 700 * Math.exp(-(t - heel) / 0.035),
    decay: 0.0006,
    level: 0.14 * level,
    lowCut: 2200,
    highCut: 7000,
  });
  addBurst(out, sr, noise, {
    at: heel + 0.004,
    attack: 0.012,
    decay: 0.02,
    level: 0.045 * level,
    lowCut: 1200,
    highCut: 4500,
  });
  if (run)
    addBurst(out, sr, noise, {
      at: f.push,
      attack: 0.008,
      decay: 0.02,
      level: 0.07 * level,
      lowCut: 1200,
      highCut: 5000,
    });
}

/** Trouser and jacket swish while running (faint, under the strike). */
function cloth(out: Float32Array, sr: number, noise: WhiteNoise, rng: Rng): void {
  addBurst(out, sr, noise, {
    at: 0,
    attack: 0.03,
    decay: 0.05,
    level: rng.range(0.035, 0.055),
    lowCut: 600,
    highCut: 3200,
  });
}

/** Step durations (s) by surface: long enough for each tail. */
const STEP_SECONDS: Readonly<Record<FootstepSurface, number>> = {
  hard: 0.28,
  gravel: 0.34,
  grass: 0.32,
  metal: 0.5,
  wet: 0.34,
};

/**
 * Loudness per surface (RMS of the first 120 ms, so every variant and shoe is equally loud):
 * grass is quieter than paving, a steel deck louder.
 */
const STEP_LOUDNESS: Readonly<Record<FootstepSurface, number>> = {
  hard: 0.07,
  gravel: 0.075,
  grass: 0.066,
  metal: 0.08,
  wet: 0.075,
};
/** Hard soles carry further than trainers. */
const SOLE_LOUDNESS: Readonly<Record<FootstepSole, number>> = { soft: 1, hard: 1.15 };

/** Heel lands this far in (s), clear of the fade-in. */
const LEAD = 0.004;

/**
 * One footstep: a gait (walk or run) on a surface in a shoe. Built from what a real step is
 * made of: a low thud of the body's weight, the heel and then the ball of the foot (separate
 * when walking), sole friction over grit, and the surface's own layer (stones, blades of
 * grass, splashes, a steel plate). Filters are low-Q, so only the steel plate rings; variants
 * come from the rng (timing, brightness, levels).
 */
export function renderFootstep(
  surface: FootstepSurface,
  gait: FootstepGait,
  sole: FootstepSole,
  sampleRate: number,
  rng: Rng,
): Float32Array {
  const sr = sampleRate;
  const out = buffer(STEP_SECONDS[surface] + (gait === 'walk' ? 0.03 : 0), sr);
  const noise = new WhiteNoise(rng.nextU32());
  const run = gait === 'run';
  const f = footfall(gait, LEAD, rng);
  const s = shoe(sole, rng);
  if (run) cloth(out, sr, noise, rng);
  switch (surface) {
    case 'hard':
      firmImpacts(out, sr, noise, rng, f, run, s, 1);
      scuff(out, sr, noise, rng, f, run, 1);
      break;
    case 'gravel':
      gravel(out, sr, noise, rng, f, run);
      break;
    case 'grass':
      grass(out, sr, noise, rng, f, run);
      break;
    case 'metal':
      metal(out, sr, noise, rng, f, run, s);
      break;
    case 'wet':
      wet(out, sr, noise, rng, f, run, s);
      break;
  }
  normalizeLoudness(out, sr, STEP_LOUDNESS[surface] * SOLE_LOUDNESS[sole], 0.12);
  return fadeEdges(out, sr, 0.002, 0.03);
}

/** Loose stones: a muffled thud and two populations of grains crunching as the weight rolls over. */
function gravel(out: Float32Array, sr: number, noise: WhiteNoise, rng: Rng, f: Footfall, run: boolean): void {
  addBurst(out, sr, noise, {
    at: f.heel,
    attack: 0.004,
    decay: run ? 0.028 : 0.024,
    level: 2,
    lowCut: 45,
    highCut: rng.range(170, 230),
  });
  const heel = f.heel;
  const toe = f.toe;
  const settle = run ? 0.05 : 0.07;
  const crunch = (t: number): number =>
    (t >= heel ? Math.exp(-(t - heel) / 0.035) : 0) + (t >= toe ? 0.7 * Math.exp(-(t - toe) / settle) : 0);
  const end = (run ? f.push : toe) + 0.12;
  addGrains(out, sr, noise, rng, {
    from: heel,
    to: end,
    rate: (t) => 900 * crunch(t),
    decay: 0.0025,
    level: 0.8,
    lowCut: 500,
    highCut: 2200,
  });
  addGrains(out, sr, noise, rng, {
    from: heel,
    to: end,
    rate: (t) => 2200 * crunch(t),
    decay: 0.0007,
    level: 0.3,
    lowCut: 2200,
    highCut: 7000,
  });
  if (run)
    addGrains(out, sr, noise, rng, {
      from: f.push,
      to: f.push + 0.05,
      rate: (t) => 2000 * Math.exp(-(t - f.push) / 0.02),
      decay: 0.0009,
      level: 0.3,
      lowCut: 1500,
      highCut: 6000,
    });
}

/** Turf: a soft thud, blades brushing the shoe, and the foot swishing out of the grass. */
function grass(out: Float32Array, sr: number, noise: WhiteNoise, rng: Rng, f: Footfall, run: boolean): void {
  addBurst(out, sr, noise, {
    at: f.heel,
    attack: 0.006,
    decay: run ? 0.03 : 0.026,
    level: 2,
    lowCut: 40,
    highCut: rng.range(220, 320),
  });
  addBurst(out, sr, noise, {
    at: f.heel,
    attack: 0.002,
    decay: 0.012,
    level: 0.35,
    lowCut: 150,
    highCut: 900,
  });
  const heel = f.heel;
  const brush = (t: number): number => Math.min(1, (t - heel) / 0.012) * Math.exp(-(t - heel) / 0.06);
  addGrains(out, sr, noise, rng, {
    from: heel,
    to: heel + 0.2,
    rate: (t) => 1800 * brush(t),
    decay: 0.0018,
    level: 0.14,
    lowCut: 900,
    highCut: 5000,
  });
  addBurst(out, sr, noise, {
    at: run ? f.push : f.toe + rng.range(0.05, 0.08),
    attack: 0.018,
    decay: 0.035,
    level: rng.range(0.05, 0.08),
    lowCut: 1000,
    highCut: 4500,
  });
}

/** A steel deck or grating: the shoe on the plate plus the plate's hollow, quickly damped boom. */
function metal(
  out: Float32Array,
  sr: number,
  noise: WhiteNoise,
  rng: Rng,
  f: Footfall,
  run: boolean,
  s: Shoe,
): void {
  firmImpacts(out, sr, noise, rng, f, run, s, 1);
  scuff(out, sr, noise, rng, f, run, 0.6);
  const base = rng.range(150, 240);
  const ratios = [1, 2.32, 3.87, 5.41, 7.18];
  const levels = [0.045, 0.03, 0.016, 0.009, 0.005];
  const decays = [0.09, 0.05, 0.03, 0.02, 0.015];
  const strike = run ? 1.3 : 1;
  for (let k = 0; k < ratios.length; k++) {
    const hz = base * ratios[k] * rng.range(0.98, 1.02);
    addMode(out, sr, Math.floor(f.heel * sr), hz, levels[k] * strike, decays[k], rng.range(0, Math.PI));
    if (!run) addMode(out, sr, Math.floor(f.toe * sr), hz, levels[k] * 0.5, decays[k], rng.range(0, Math.PI));
  }
}

/** Rain-soaked paving: duller slaps, a spray of water from under the sole and a few droplets. */
function wet(
  out: Float32Array,
  sr: number,
  noise: WhiteNoise,
  rng: Rng,
  f: Footfall,
  run: boolean,
  s: Shoe,
): void {
  firmImpacts(out, sr, noise, rng, f, run, s, 0.8);
  const heel = f.heel;
  const toe = f.toe;
  const spray = (t: number): number =>
    (t >= heel ? Math.min(1, (t - heel) / 0.003) * Math.exp(-(t - heel) / 0.04) : 0) +
    (t >= toe ? 0.5 * Math.exp(-(t - toe) / 0.03) : 0);
  addGrains(out, sr, noise, rng, {
    from: heel,
    to: heel + 0.16,
    rate: (t) => (run ? 4200 : 3000) * spray(t),
    decay: 0.0012,
    level: 0.1,
    lowCut: 1200,
    highCut: 5000,
  });
  addBurst(out, sr, noise, {
    at: heel + 0.002,
    attack: 0.004,
    decay: 0.03,
    level: run ? 0.3 : 0.22,
    lowCut: 700,
    highCut: 4500,
  });
  const drops = rng.int(2, run ? 6 : 5);
  for (let i = 0; i < drops; i++)
    addBlip(
      out,
      sr,
      heel + rng.range(0.015, 0.15),
      rng.range(900, 2200),
      rng.range(0.005, 0.01),
      rng.range(0.04, 0.08),
    );
}

/** A swimming stroke: an arm cutting in, a slosh of water and bubbles. */
export function renderSwimStroke(sampleRate: number, rng: Rng): Float32Array {
  const sr = sampleRate;
  const out = buffer(0.6, sr);
  const noise = new WhiteNoise(rng.nextU32());
  addBurst(out, sr, noise, { at: 0.01, attack: 0.05, decay: 0.11, level: 1.6, lowCut: 120, highCut: 900 });
  addGrains(out, sr, noise, rng, {
    from: 0.01,
    to: 0.35,
    rate: (t) => 1600 * Math.min(1, t / 0.04) * Math.exp(-t / 0.12),
    decay: 0.0015,
    level: 0.3,
    lowCut: 1200,
    highCut: 6000,
  });
  const bubbles = rng.int(5, 10);
  for (let i = 0; i < bubbles; i++)
    addBlip(
      out,
      sr,
      rng.range(0.06, 0.45),
      rng.range(450, 1400),
      rng.range(0.008, 0.016),
      rng.range(0.05, 0.12),
    );
  return fadeEdges(normalize(out, 0.7), sr, 0.005, 0.05);
}

/** Landing after a fall: both feet strike close together, the knees take the weight, clothes rustle. */
export function renderLanding(sampleRate: number, rng: Rng): Float32Array {
  const sr = sampleRate;
  const out = buffer(0.42, sr);
  const noise = new WhiteNoise(rng.nextU32());
  const s = shoe('soft', rng);
  firmImpacts(out, sr, noise, rng, footfall('run', LEAD, rng), true, s, 1);
  firmImpacts(out, sr, noise, rng, footfall('run', LEAD + rng.range(0.018, 0.035), rng), true, s, 0.9);
  addBurst(out, sr, noise, { at: LEAD, attack: 0.005, decay: 0.05, level: 3.5, lowCut: 30, highCut: 120 });
  addBurst(out, sr, noise, { at: 0.02, attack: 0.02, decay: 0.07, level: 0.08, lowCut: 700, highCut: 3500 });
  scuff(out, sr, noise, rng, footfall('run', LEAD, rng), true, 1.2);
  return fadeEdges(normalize(out, 0.9), sr, 0.002, 0.03);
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
