import { describe, expect, it } from 'vitest';
import type { LexiconEntry } from '../../content/speech-lexicon';
import { lexiconFingerprint, lexiconSegments } from './lexicon';

const LEX: LexiconEntry[] = [
  { match: 'Teo', say: 'Tay-oh' },
  { match: 'Teo Krane', say: 'Tay-oh Crane' },
  { match: '102.7', say: 'one oh two point seven' },
  { match: 'Mm', say: 'Hmm' },
];

describe('lexicon', () => {
  it('matches whole words, case-insensitively, the longest entry first', () => {
    expect(lexiconSegments('Ask teo. Teo Krane knows.', LEX)).toEqual([
      { text: 'Ask ', say: null },
      { text: 'teo', say: 'Tay-oh' },
      { text: '. ', say: null },
      { text: 'Teo Krane', say: 'Tay-oh Crane' },
      { text: ' knows.', say: null },
    ]);
    // Inside a longer word or number: no match.
    expect(lexiconSegments('Teodor and 1102.75 and Mmm', LEX)).toEqual([
      { text: 'Teodor and 1102.75 and Mmm', say: null },
    ]);
    expect(lexiconSegments('Mm. DEEP HARBOR 102.7.', LEX).filter((s) => s.say !== null)).toEqual([
      { text: 'Mm', say: 'Hmm' },
      { text: '102.7', say: 'one oh two point seven' },
    ]);
    expect(lexiconSegments('', LEX)).toEqual([]);
  });

  it('fingerprints only the entries a line uses', () => {
    expect(lexiconFingerprint('No names here.', LEX)).toBe('0');
    const before = lexiconFingerprint('Teo called.', LEX);
    expect(before).toMatch(/^[0-9a-f]{8}$/);
    const changed = LEX.map((e) => (e.match === 'Teo' ? { ...e, say: 'Tee-oh' } : e));
    expect(lexiconFingerprint('Teo called.', changed)).not.toBe(before);
    expect(lexiconFingerprint('No names here.', changed)).toBe('0');
  });
});
