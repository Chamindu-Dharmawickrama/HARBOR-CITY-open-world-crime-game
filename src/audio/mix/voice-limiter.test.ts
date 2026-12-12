import { describe, expect, it } from 'vitest';
import { VoiceLimiter } from './voice-limiter';

describe('VoiceLimiter', () => {
  it('hands out free slots until the cap, counting per bus', () => {
    const limiter = new VoiceLimiter(4, 3);
    const slots = [0, 1, 2, 3].map((i) => limiter.acquire(50, 1, 0, i % 2));
    expect(new Set(slots).size).toBe(4);
    expect(limiter.active).toBe(4);
    expect(limiter.activeOnBus(0)).toBe(2);
    expect(limiter.activeOnBus(1)).toBe(2);
    expect(limiter.peak).toBe(4);
    expect(limiter.steals).toBe(0);
  });

  it('steals the least important voice for a more important sound', () => {
    const limiter = new VoiceLimiter(3, 2);
    const loud = limiter.acquire(80, 1, 0, 0);
    const footstep = limiter.acquire(20, 0.5, 0, 1);
    const mid = limiter.acquire(50, 1, 0, 0);
    const gunshot = limiter.acquire(90, 1, 0.05, 0);
    expect(gunshot).toBe(footstep);
    expect(limiter.lastStolen).toBe(true);
    expect(limiter.lastStolenBus).toBe(1);
    expect(limiter.steals).toBe(1);
    expect(limiter.active).toBe(3);
    expect(limiter.activeOnBus(1)).toBe(0);
    expect(limiter.isBusy(loud)).toBe(true);
    expect(limiter.isBusy(mid)).toBe(true);
  });

  it('drops a sound that matters less than everything playing', () => {
    const limiter = new VoiceLimiter(2, 1);
    limiter.acquire(90, 1, 0, 0);
    limiter.acquire(90, 1, 0, 0);
    expect(limiter.acquire(10, 1, 0.1, 0)).toBe(-1);
    expect(limiter.dropped).toBe(1);
    expect(limiter.lastStolen).toBe(false);
    expect(limiter.active).toBe(2);
  });

  it('lets old voices go first: importance halves with age', () => {
    const limiter = new VoiceLimiter(2, 1, 1);
    const old = limiter.acquire(60, 1, 0, 0);
    const fresh = limiter.acquire(60, 1, 2.9, 0);
    expect(limiter.importance(old, 3)).toBeCloseTo(60 * 0.125, 4);
    // Equal priority, but the old voice (3 s, 1/8 left) loses to a new one.
    const next = limiter.acquire(60, 1, 3, 0);
    expect(next).toBe(old);
    expect(limiter.isBusy(fresh)).toBe(true);
  });

  it('never exceeds its capacity under a flood of sounds', () => {
    const limiter = new VoiceLimiter(32, 6);
    let t = 0;
    for (let i = 0; i < 2000; i++) {
      t += 0.004;
      const slot = limiter.acquire(20 + (i % 9) * 10, 0.2 + ((i * 7) % 10) / 12, t, i % 6);
      if (slot >= 0 && i % 5 === 0) limiter.release(slot);
      expect(limiter.active).toBeLessThanOrEqual(32);
    }
    expect(limiter.peak).toBe(32);
    expect(limiter.steals).toBeGreaterThan(0);
    let sum = 0;
    for (let b = 0; b < 6; b++) sum += limiter.activeOnBus(b);
    expect(sum).toBe(limiter.active);
  });

  it('ignores releases of free or invalid slots and updates audibility', () => {
    const limiter = new VoiceLimiter(2, 1);
    limiter.release(0);
    limiter.release(-1);
    limiter.release(9);
    expect(limiter.active).toBe(0);
    const slot = limiter.acquire(50, 1, 0, 0);
    limiter.setAudibility(slot, 0.1);
    expect(limiter.importance(slot, 0)).toBeCloseTo(5);
    limiter.release(slot);
    expect(limiter.active).toBe(0);
    expect(limiter.importance(slot, 0)).toBe(0);
  });
});
