import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import { rms, toneMagnitude } from './dsp';
import { FOOTSTEP_GAITS, FOOTSTEP_SOLES, FOOTSTEP_SURFACES, renderFootstep } from './foley-sounds';

const SR = 44100;

/** Spectral centroid (Hz) and the share of energy above 2.5 kHz, from 25 Hz bins up to 11 kHz. */
function spectrum(x: Float32Array): { centroid: number; high: number } {
  let total = 0;
  let weighted = 0;
  let high = 0;
  for (let hz = 25; hz <= 11000; hz += 25) {
    const p = toneMagnitude(x, hz, SR) ** 2;
    total += p;
    weighted += hz * p;
    if (hz > 2500) high += p;
  }
  return { centroid: weighted / total, high: high / total };
}

/** RMS in 2 ms windows from `from` to `to` seconds. */
function envelope(x: Float32Array, from: number, to: number): number[] {
  const w = Math.floor(0.002 * SR);
  const out: number[] = [];
  for (let i = Math.floor(from * SR); i + w <= Math.floor(to * SR); i += w) out.push(rms(x, i, i + w));
  return out;
}

describe('footstep recipes', () => {
  it('paving in trainers is a soft thud and tap, not a bright metallic tick', () => {
    for (const gait of FOOTSTEP_GAITS) {
      for (let v = 0; v < 3; v++) {
        const { centroid, high } = spectrum(
          renderFootstep('hard', gait, 'soft', SR, new Rng(`soft${gait}${v}`)),
        );
        expect(centroid, gait).toBeLessThan(1800);
        expect(high, gait).toBeLessThan(0.2);
      }
    }
  });

  it('hard soles are brighter than trainers (on wet paving the splash covers the shoe)', () => {
    for (const surface of ['hard', 'metal'] as const) {
      const soft = spectrum(renderFootstep(surface, 'walk', 'soft', SR, new Rng(surface))).centroid;
      const hard = spectrum(renderFootstep(surface, 'walk', 'hard', SR, new Rng(surface))).centroid;
      expect(hard, surface).toBeGreaterThan(soft * 1.3);
    }
  });

  it('a walking step lands heel first, then the ball of the foot', () => {
    for (let v = 0; v < 4; v++) {
      const x = renderFootstep('hard', 'walk', 'soft', SR, new Rng(`heel${v}`));
      const gap = Math.min(...envelope(x, 0.035, 0.058));
      const toe = Math.max(...envelope(x, 0.058, 0.095));
      expect(toe).toBeGreaterThan(gap * 2);
    }
  });

  it('every variant of a set is equally loud', () => {
    for (const surface of FOOTSTEP_SURFACES) {
      for (const sole of FOOTSTEP_SOLES) {
        const levels = [0, 1, 2, 3].map((v) =>
          rms(renderFootstep(surface, 'walk', sole, SR, new Rng(`${surface}${sole}${v}`)), 0, 0.12 * SR),
        );
        expect(Math.max(...levels) / Math.min(...levels), `${surface} ${sole}`).toBeLessThan(1.2);
      }
    }
  });
});
