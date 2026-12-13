import { describe, expect, it } from 'vitest';
import { isBehind } from './melee';

describe('isBehind', () => {
  // A character at the origin facing +Z (yaw 0).
  it('is true straight behind and in the rear quarter', () => {
    expect(isBehind(0, 0, 0, 0, -1)).toBe(true);
    expect(isBehind(0, 0, 0, 0.5, -1)).toBe(true);
    expect(isBehind(0, 0, 0, -0.5, -1)).toBe(true);
  });

  it('is false in front and to the side', () => {
    expect(isBehind(0, 0, 0, 0, 1)).toBe(false);
    expect(isBehind(0, 0, 0, 1, 0)).toBe(false);
    expect(isBehind(0, 0, 0, -1, -0.2)).toBe(false);
  });

  it('follows the facing and wraps around ±π', () => {
    // Facing −Z: the attacker at +Z is behind.
    expect(isBehind(0, 0, Math.PI, 0, 1)).toBe(true);
    expect(isBehind(0, 0, -Math.PI, 0.3, 1)).toBe(true);
    expect(isBehind(5, 5, Math.PI / 2, 4, 5)).toBe(true);
    expect(isBehind(5, 5, Math.PI / 2, 6, 5)).toBe(false);
  });

  it('is false on top of the character', () => {
    expect(isBehind(1, 1, 0, 1, 1)).toBe(false);
  });
});
