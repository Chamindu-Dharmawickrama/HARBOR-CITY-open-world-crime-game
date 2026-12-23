import { describe, expect, it } from 'vitest';
import { ANIMATION_CLIPS } from '../../content/animations';
import { gestureFor } from './cutscene-setup';

describe('gestureFor', () => {
  it('shrugs at a question first, then varies; the same line always moves the same way', () => {
    expect(gestureFor('Who is this?', 0)).toBe('talkShrug');
    expect(gestureFor('Who is this?', 1)).not.toBe('talkShrug');
    expect(gestureFor('Coffee first.', 0)).toBe(gestureFor('Coffee first.', 0));
    const kinds = new Set([0, 1, 2].map((i) => gestureFor('Coffee first. Then the truth.', i)));
    expect(kinds.size).toBe(3);
  });

  it('only uses clips that exist', () => {
    const ids = new Set(ANIMATION_CLIPS.map((c) => c.name));
    for (let i = 0; i < 6; i++) expect(ids.has(gestureFor(`line ${i}`, i))).toBe(true);
    expect(ids.has(gestureFor('Really?', 0))).toBe(true);
  });
});
