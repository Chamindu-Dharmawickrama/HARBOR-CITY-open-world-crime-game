import { describe, expect, it } from 'vitest';
import { Biquad, rms, toneMagnitude } from './dsp';
import { createEngineDspParams, EngineDsp } from './engine-dsp';
import {
  createEngineVoiceParams,
  engineVoiceParams,
  firingFrequency,
  type EngineInputs,
  type EngineSoundProfile,
} from './engine-model';

const SEDAN: EngineSoundProfile = {
  cylinders: 4,
  strokes: 4,
  uneven: 0,
  exhaustHz: 110,
  intake: 0.4,
  rough: 0.05,
  diesel: 0,
  crackle: 0.2,
  level: 0.8,
};

function inputs(overrides: Partial<EngineInputs> = {}): EngineInputs {
  return {
    rpm: 3000,
    idleRpm: 800,
    redlineRpm: 6500,
    throttle: 1,
    accelG: 0.3,
    shifting: false,
    engineOn: true,
    health: 1,
    gear: 2,
    ...overrides,
  };
}

function render(
  rpm: number,
  cylinders: number,
  strokes: 2 | 4,
  uneven = 0,
  seconds = 1,
  sr = 32000,
  overrides: Partial<ReturnType<typeof createEngineDspParams>> = {},
): Float32Array {
  const dsp = new EngineDsp(sr, 1234);
  const p = createEngineDspParams();
  p.rpm = rpm;
  p.cylinders = cylinders;
  p.strokes = strokes;
  p.uneven = uneven;
  p.throttle = 0.6;
  p.load = 0.5;
  p.rough = 0;
  Object.assign(p, overrides);
  const out = new Float32Array(Math.floor(seconds * sr));
  for (let i = 0; i < out.length; i += 128) dsp.render(out, i, Math.min(128, out.length - i), p);
  return out;
}

describe('engine model', () => {
  it('maps RPM to the firing-pulse rate by cylinder count and stroke', () => {
    expect(firingFrequency(3000, 4, 4)).toBe(100);
    expect(firingFrequency(6000, 4, 4)).toBe(200);
    expect(firingFrequency(3000, 8, 4)).toBe(200);
    expect(firingFrequency(3000, 1, 4)).toBe(25);
    expect(firingFrequency(6000, 3, 2)).toBe(300);
    expect(firingFrequency(-100, 4, 4)).toBe(0);
  });

  it('shapes load, level and overrun crackle from throttle and acceleration', () => {
    const out = createEngineVoiceParams();
    engineVoiceParams(SEDAN, inputs(), out);
    expect(out.pulseHz).toBe(100);
    const pulling = out.load;
    expect(pulling).toBeGreaterThan(0.8);
    engineVoiceParams(SEDAN, inputs({ shifting: true }), out);
    expect(out.load).toBeLessThan(pulling * 0.5);
    engineVoiceParams(SEDAN, inputs({ throttle: 0, rpm: 6000 }), out);
    expect(out.load).toBe(0);
    expect(out.crackle).toBeGreaterThan(0);
    engineVoiceParams(SEDAN, inputs({ throttle: 0, rpm: 1500 }), out);
    expect(out.crackle).toBe(0);
    const idle = engineVoiceParams(SEDAN, inputs({ rpm: 800, throttle: 0 }), createEngineVoiceParams()).level;
    const revving = engineVoiceParams(
      SEDAN,
      inputs({ rpm: 6000, throttle: 1 }),
      createEngineVoiceParams(),
    ).level;
    expect(revving).toBeGreaterThan(idle * 1.8);
    engineVoiceParams(SEDAN, inputs({ engineOn: false }), out);
    expect(out.level).toBe(0);
    engineVoiceParams(SEDAN, inputs({ health: 0.2 }), out);
    expect(out.rough).toBeGreaterThan(SEDAN.rough + 0.3);
  });

  it('is louder pulling than coasting at the same revs, and whines in reverse', () => {
    const pulling = engineVoiceParams(SEDAN, inputs({ rpm: 5000 }), createEngineVoiceParams());
    const coasting = engineVoiceParams(
      SEDAN,
      inputs({ rpm: 5000, throttle: 0, accelG: -0.2 }),
      createEngineVoiceParams(),
    );
    expect(pulling.level).toBeGreaterThan(coasting.level * 1.5);
    const reverse = engineVoiceParams(SEDAN, inputs({ gear: -1, throttle: 0.5 }), createEngineVoiceParams());
    expect(reverse.whine).toBeGreaterThan(0.5);
    expect(pulling.whine).toBeLessThan(0.1);
  });
});

describe('engine DSP', () => {
  it('puts its energy at the firing frequency and follows the revs', () => {
    const sr = 32000;
    const low = render(3000, 4, 4);
    const start = Math.floor(0.2 * sr);
    const at100 = toneMagnitude(low, 100, sr, start);
    const off = toneMagnitude(low, 73, sr, start);
    expect(at100).toBeGreaterThan(off * 4);
    const high = render(6000, 4, 4);
    expect(toneMagnitude(high, 200, sr, start)).toBeGreaterThan(toneMagnitude(high, 100, sr, start) * 2);
  });

  it('adds half-order burble for uneven firing (cross-plane V8)', () => {
    const sr = 32000;
    const start = Math.floor(0.2 * sr);
    // 8 cylinders at 3000 rpm: firing at 200 Hz, one crank cycle at 25 Hz.
    const even = render(3000, 8, 4, 0);
    const uneven = render(3000, 8, 4, 0.8);
    const sub = (data: Float32Array): number =>
      toneMagnitude(data, 25, sr, start) + toneMagnitude(data, 50, sr, start);
    expect(sub(uneven)).toBeGreaterThan(sub(even) * 3);
  });

  it('stays bounded, finite and deterministic', () => {
    const a = render(7200, 6, 4, 0.3, 0.5);
    const b = render(7200, 6, 4, 0.3, 0.5);
    expect(a).toEqual(b);
    let peak = 0;
    for (const v of a) {
      expect(Number.isFinite(v)).toBe(true);
      peak = Math.max(peak, Math.abs(v));
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.01);
  });

  it('whines at a fixed gear order of the revs', () => {
    const sr = 32000;
    const start = Math.floor(0.2 * sr);
    // 2400 rpm = 40 rev/s; gear order 9.5 → 380 Hz.
    const quiet = render(2400, 4, 4, 0, 1, sr, { whine: 0 });
    const whining = render(2400, 4, 4, 0, 1, sr, { whine: 1 });
    expect(toneMagnitude(whining, 380, sr, start)).toBeGreaterThan(toneMagnitude(quiet, 380, sr, start) * 3);
  });

  it('gets brighter under load (more energy above 1.5 kHz relative to the whole)', () => {
    const highShare = (data: Float32Array): number => {
      const hp = new Biquad('highpass', 1500, 0.7, 32000);
      const high = data.map((v) => hp.process(v));
      return rms(high, 6400) / rms(data, 6400);
    };
    const light = render(3500, 4, 4, 0, 1, 32000, { load: 0.05, throttle: 0.1 });
    const heavy = render(3500, 4, 4, 0, 1, 32000, { load: 1, throttle: 1 });
    expect(highShare(heavy)).toBeGreaterThan(highShare(light) * 1.3);
  });

  it('keeps the exhaust resonance where the pipe puts it as the revs sweep', () => {
    // Firing harmonics near the pipe's resonance (~150 Hz) come out stronger than ones in the
    // trough between its odd modes (~300 Hz): measure both at the same firing rate.
    const sr = 32000;
    const start = Math.floor(0.2 * sr);
    const data = render(2250, 4, 4, 0, 1, sr, { exhaustHz: 140, intake: 0 });
    // 2250 rpm, 4 cylinders: firing 75 Hz → harmonics at 150 (resonance) and 300 (trough).
    expect(toneMagnitude(data, 150, sr, start)).toBeGreaterThan(toneMagnitude(data, 300, sr, start));
  });
});
