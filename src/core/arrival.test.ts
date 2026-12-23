import { describe, expect, it } from 'vitest';
import { Arrival } from './arrival';

describe('Arrival', () => {
  it('lasts for the first seconds, and again for a moment after a jump, not on the way there', () => {
    const arrival = new Arrival(6);
    let x = 0;
    const drive = (seconds: number): void => {
      for (let i = 0; i < seconds * 60; i++) expect(arrival.update((x += 1), 0, 1 / 60)).toBe(false);
    };
    drive(5);
    expect(arrival.active).toBe(true);
    drive(2);
    expect(arrival.active).toBe(false);
    drive(30);
    expect(arrival.active).toBe(false);
    expect(arrival.update((x += 400), 0, 1 / 60)).toBe(true);
    expect(arrival.active).toBe(true);
    drive(3);
    expect(arrival.active).toBe(false);
  });
});
