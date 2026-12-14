import type { Rng } from '../../core/rng';
import { addMode, Biquad, makeLoop, normalize, OnePole, PinkNoise, WhiteNoise } from './dsp';

/** Seamless background loops (ambience layers, tyres, wash, static, fire). */
export const LOOP_SOUNDS = [
  'traffic',
  'rain',
  'drips',
  'water',
  'wind',
  'crickets',
  'nightlife',
  'hum',
  'squeal',
  'wash',
  'road',
  'static',
  'fire',
  'trafficBed',
  'crackle',
] as const;
export type LoopSound = (typeof LOOP_SOUNDS)[number];

const OVERLAP = 0.5;

/** Slow random modulation: a sum of a few sines at seeded rates (0..1). */
function slowLfo(rng: Rng, count: number, minHz: number, maxHz: number): (t: number) => number {
  const rates = Array.from({ length: count }, () => rng.range(minHz, maxHz));
  const phases = Array.from({ length: count }, () => rng.range(0, Math.PI * 2));
  return (t) => {
    let s = 0;
    for (let k = 0; k < count; k++) s += Math.sin(2 * Math.PI * rates[k] * t + phases[k]);
    return 0.5 + 0.5 * (s / count);
  };
}

/** Renders the loop `kind` (`seconds` long once looped). */
export function renderLoop(kind: LoopSound, sampleRate: number, rng: Rng, seconds = 6): Float32Array {
  const total = Math.ceil((seconds + OVERLAP) * sampleRate);
  const out = new Float32Array(total);
  const white = new WhiteNoise(rng.nextU32());
  const pink = new PinkNoise(white);
  switch (kind) {
    case 'traffic': {
      const lp = new OnePole(260, sampleRate);
      const lp2 = new OnePole(260, sampleRate);
      const hiss = new Biquad('bandpass', 2400, 0.7, sampleRate);
      const swell = slowLfo(rng, 4, 0.05, 0.3);
      const pass = slowLfo(rng, 3, 0.08, 0.2);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        const w = white.next();
        out[i] =
          lp2.process(lp.process(w)) * 14 * (0.5 + 0.5 * swell(t)) +
          hiss.process(pink.next()) * 0.25 * pass(t) ** 3;
      }
      break;
    }
    case 'rain': {
      const hp = new Biquad('highpass', 700, 0.7, sampleRate);
      const lp = new OnePole(8500, sampleRate);
      const flutter = slowLfo(rng, 3, 0.2, 1.1);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        let y = lp.process(hp.process(pink.next())) * (0.8 + 0.2 * flutter(t));
        if (rng.chance(0.0025)) y += white.next() * 0.6;
        out[i] = y;
      }
      break;
    }
    case 'drips': {
      for (let d = 0; d < seconds * 16; d++) {
        const at = Math.floor(rng.range(0, seconds) * sampleRate);
        const hz = rng.range(1400, 4200);
        addMode(out, sampleRate, at, hz, rng.range(0.1, 0.5), rng.range(0.004, 0.015));
        addMode(out, sampleRate, at + 40, hz * 0.6, rng.range(0.05, 0.2), 0.01);
      }
      const hp = new Biquad('highpass', 2500, 0.7, sampleRate);
      for (let i = 0; i < total; i++) out[i] += hp.process(white.next()) * 0.03;
      break;
    }
    case 'water': {
      const lp = new OnePole(450, sampleRate);
      const gurgle = new Biquad('bandpass', 600, 2, sampleRate);
      const waves = slowLfo(rng, 3, 0.15, 0.45);
      let burst = 0;
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        if (rng.chance(0.0004)) burst = rng.range(0.3, 1);
        const w = white.next();
        if ((i & 255) === 0) gurgle.set('bandpass', 300 + 600 * waves(t * 3.1), 2.5, sampleRate);
        out[i] = lp.process(w) * 6 * waves(t) ** 2 + gurgle.process(w) * burst * 0.8;
        burst *= 0.9993;
      }
      break;
    }
    case 'wind': {
      const band = new Biquad('bandpass', 600, 0.8, sampleRate);
      const gust = slowLfo(rng, 4, 0.06, 0.4);
      const tone = slowLfo(rng, 2, 0.05, 0.2);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        if ((i & 127) === 0) band.set('bandpass', 350 + 650 * tone(t), 0.9, sampleRate);
        out[i] = band.process(pink.next()) * (0.25 + 0.75 * gust(t) ** 2);
      }
      break;
    }
    case 'crickets': {
      const crickets = 5;
      for (let c = 0; c < crickets; c++) {
        const carrier = rng.range(3900, 5200);
        const chirpRate = rng.range(1.4, 2.6);
        const pulses = rng.int(2, 5);
        const level = rng.range(0.3, 1);
        const phase0 = rng.range(0, 1);
        for (let i = 0; i < total; i++) {
          const t = i / sampleRate;
          const cyc = (t * chirpRate + phase0) % 1;
          const pulseT = cyc * (1 / chirpRate) * 30;
          const pulse = pulseT < pulses ? Math.sin(Math.PI * (pulseT % 1)) ** 2 : 0;
          out[i] += Math.sin(2 * Math.PI * carrier * t) * pulse * level;
        }
      }
      break;
    }
    case 'nightlife': {
      // Crowd murmur: noise through vowel formants with syllable-rate envelopes, plus a club kick.
      const voices = 7;
      for (let v = 0; v < voices; v++) {
        const f1 = new Biquad('bandpass', rng.range(400, 800), 3, sampleRate);
        const f2 = new Biquad('bandpass', rng.range(1100, 2200), 4, sampleRate);
        const rate = rng.range(3.5, 6);
        const talk = slowLfo(rng, 2, 0.05, 0.2);
        const level = rng.range(0.4, 1);
        for (let i = 0; i < total; i++) {
          const t = i / sampleRate;
          const w = white.next();
          const syl = Math.max(0, Math.sin(2 * Math.PI * rate * t + v)) ** 2 * (talk(t) > 0.45 ? 1 : 0.15);
          out[i] += (f1.process(w) + 0.6 * f2.process(w)) * syl * level * 0.6;
        }
      }
      const beat = 60 / 124;
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        const bt = t % beat;
        out[i] += Math.sin(2 * Math.PI * (48 + 40 * Math.exp(-bt / 0.03)) * bt) * Math.exp(-bt / 0.12) * 0.5;
      }
      break;
    }
    case 'hum': {
      const lp = new OnePole(900, sampleRate);
      const wobble = slowLfo(rng, 2, 0.1, 0.4);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        out[i] =
          Math.sin(2 * Math.PI * 60 * t) * 0.5 +
          Math.sin(2 * Math.PI * 120.4 * t) * 0.35 * wobble(t) +
          Math.sin(2 * Math.PI * 180 * t) * 0.15 +
          lp.process(white.next()) * 0.4;
      }
      break;
    }
    case 'squeal': {
      const band = new Biquad('bandpass', 1150, 9, sampleRate);
      const band2 = new Biquad('bandpass', 2350, 7, sampleRate);
      const jitter = slowLfo(rng, 4, 3, 11);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        if ((i & 63) === 0) {
          const hz = 1000 + 300 * jitter(t);
          band.set('bandpass', hz, 9, sampleRate);
          band2.set('bandpass', hz * 2.05, 7, sampleRate);
        }
        const w = white.next();
        out[i] = band.process(w) * 6 + band2.process(w) * 2.5;
      }
      break;
    }
    case 'road': {
      // Tyre roar: dark rumble from the tread on the asphalt, a hollow cavity hum and a little
      // texture hiss, with the slow swell of a road surface that is never quite uniform.
      const rumble = new OnePole(170, sampleRate);
      const rumble2 = new OnePole(170, sampleRate);
      const cavity = new Biquad('bandpass', 220, 2.2, sampleRate);
      const tread = new Biquad('bandpass', 850, 0.8, sampleRate);
      const hiss = new Biquad('bandpass', 2600, 0.7, sampleRate);
      const texture = slowLfo(rng, 4, 0.3, 2.2);
      const patches = slowLfo(rng, 3, 0.05, 0.25);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        const w = white.next();
        const k = 0.75 + 0.25 * texture(t);
        out[i] =
          rumble2.process(rumble.process(w)) * 9 * k +
          cavity.process(w) * 0.9 +
          tread.process(pink.next()) * 0.9 * (0.6 + 0.4 * patches(t)) +
          hiss.process(w) * 0.12 * k;
      }
      break;
    }
    case 'wash': {
      const band = new Biquad('bandpass', 700, 0.6, sampleRate);
      const chop = slowLfo(rng, 4, 0.5, 2.5);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        out[i] = band.process(white.next()) * (0.4 + 0.6 * chop(t));
      }
      break;
    }
    case 'static': {
      const band = new Biquad('bandpass', 2600, 0.5, sampleRate);
      for (let i = 0; i < total; i++) {
        let y = band.process(white.next());
        if (rng.chance(0.002)) y += white.next() * 2;
        out[i] = y;
      }
      break;
    }
    case 'fire': {
      const lp = new OnePole(350, sampleRate);
      const crackle = new Biquad('bandpass', 3000, 1.2, sampleRate);
      const flicker = slowLfo(rng, 3, 0.3, 1.5);
      let pop = 0;
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        if (rng.chance(0.0015)) pop = rng.range(0.3, 1);
        const w = white.next();
        out[i] = lp.process(w) * 5 * (0.5 + 0.5 * flicker(t)) + crackle.process(w) * pop * 2;
        pop *= 0.992;
      }
      break;
    }
    case 'trafficBed': {
      // Many distant engines: low, slowly beating tones plus tyre roar.
      const lp = new OnePole(180, sampleRate);
      const roar = new Biquad('bandpass', 900, 0.6, sampleRate);
      const engines = Array.from({ length: 6 }, () => ({
        hz: rng.range(32, 70),
        drift: slowLfo(rng, 2, 0.05, 0.25),
      }));
      const phases = new Float64Array(engines.length);
      const swell = slowLfo(rng, 3, 0.04, 0.2);
      for (let i = 0; i < total; i++) {
        const t = i / sampleRate;
        let y = 0;
        for (let e = 0; e < engines.length; e++) {
          const en = engines[e];
          phases[e] += (2 * Math.PI * en.hz * (0.85 + 0.3 * en.drift(t))) / sampleRate;
          y += Math.sin(phases[e]) + 0.4 * Math.sin(2 * phases[e]);
        }
        out[i] = lp.process(y) * 0.5 + roar.process(pink.next()) * 0.5 * swell(t);
      }
      break;
    }
    case 'crackle': {
      // Vinyl: soft surface hiss, sparse clicks and the odd louder pop.
      const hiss = new Biquad('bandpass', 3200, 0.6, sampleRate);
      for (let i = 0; i < total; i++) {
        let y = hiss.process(white.next()) * 0.06;
        if (rng.chance(0.0009)) y += white.next() * rng.range(0.3, 1);
        else if (rng.chance(0.00005)) y += rng.range(-1, 1) * 1.6;
        out[i] = y;
      }
      break;
    }
  }
  return normalize(makeLoop(out, sampleRate, OVERLAP), 0.7);
}
