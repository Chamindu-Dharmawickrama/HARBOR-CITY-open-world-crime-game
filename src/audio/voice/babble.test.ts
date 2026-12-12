import { describe, expect, it } from 'vitest';
import { babbleLine, voiceProfile } from './babble';

const LINE = 'You made it off the ferry, kid. Now get in the car!';

describe('babble voices', () => {
  it('gives every speaker a stable voice of their own', () => {
    expect(voiceProfile('marla')).toEqual(voiceProfile('marla'));
    const a = voiceProfile('marla');
    const b = voiceProfile('benny');
    expect(a.seed).not.toBe(b.seed);
    expect([a.pitch, a.formant, a.rate]).not.toEqual([b.pitch, b.formant, b.rate]);
    for (const id of ['cass', 'dez', 'marla', 'nico', 'benny', 'dj-neon']) {
      const v = voiceProfile(id);
      expect(v.pitch).toBeGreaterThan(80);
      expect(v.pitch).toBeLessThan(250);
      expect(v.rate).toBeGreaterThan(4);
    }
    expect(voiceProfile('benny', { pitch: 90 }).pitch).toBe(90);
  });

  it('is deterministic per speaker and text, and differs between speakers', () => {
    const marla = voiceProfile('marla');
    expect(babbleLine(LINE, marla)).toEqual(babbleLine(LINE, marla));
    const benny = babbleLine(LINE, voiceProfile('benny', { pitch: 90, formant: 0.9 }));
    const marlaLine = babbleLine(LINE, voiceProfile('marla', { pitch: 190, formant: 1.15 }));
    expect(benny.syllables[0]?.f0Start).toBeLessThan(marlaLine.syllables[0]?.f0Start ?? 0);
    expect(benny.syllables[0]?.f1).toBeLessThan(marlaLine.syllables[0]?.f1 ?? 0);
  });

  it('builds syllables with plausible formants and timing', () => {
    const line = babbleLine(LINE, voiceProfile('cass'));
    // About one syllable per vowel group: "You made it off the fer-ry kid now get in the car".
    expect(line.syllables.length).toBeGreaterThanOrEqual(11);
    expect(line.syllables.length).toBeLessThanOrEqual(16);
    let t = 0;
    for (const s of line.syllables) {
      expect(s.start).toBeGreaterThanOrEqual(t - 1e-9);
      t = s.start + s.onset + s.vowel;
      expect(s.f1).toBeGreaterThan(200);
      expect(s.f1).toBeLessThan(1000);
      expect(s.f2).toBeGreaterThan(s.f1);
      expect(s.f3).toBeGreaterThan(s.f2);
      expect(s.amp).toBeGreaterThan(0);
    }
    expect(line.duration).toBeCloseTo(t, 9);
    expect(line.syllables.some((s) => s.onsetKind === 'fricative')).toBe(true);
    expect(line.syllables.some((s) => s.onsetKind === 'plosive')).toBe(true);
  });

  it('rises at a question and fits the subtitle time', () => {
    const v = voiceProfile('nico');
    const q = babbleLine('Are you ready?', v);
    const last = q.syllables[q.syllables.length - 1];
    expect(last?.f0End).toBeGreaterThan(last?.f0Start ?? Infinity);
    const long = 'This is a very long sentence that keeps going and going well past its welcome on screen.';
    const fitted = babbleLine(long, v, 2);
    expect(fitted.duration).toBeLessThanOrEqual(2);
    expect(babbleLine(long, v).duration).toBeGreaterThan(fitted.duration);
    expect(babbleLine('', v).syllables).toHaveLength(0);
    expect(babbleLine('...', v).duration).toBe(0);
  });
});
