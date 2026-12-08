import { describe, expect, it } from 'vitest';
import { DIALOGUE, Dialogue, lineDuration } from './dialogue';

const DT = 1 / 60;

function run(d: Dialogue, seconds: number): void {
  for (let t = 0; t < seconds - 1e-9; t += DT) d.step(DT);
}

describe('Dialogue', () => {
  it('reading time grows with the text and is clamped', () => {
    expect(lineDuration({ speaker: 'a', text: 'Hi.' })).toBe(DIALOGUE.min);
    expect(lineDuration({ speaker: 'a', text: 'x'.repeat(500) })).toBe(DIALOGUE.max);
    const mid = lineDuration({ speaker: 'a', text: 'x'.repeat(60) });
    expect(mid).toBeCloseTo(DIALOGUE.base + DIALOGUE.perChar * 60);
    expect(lineDuration({ speaker: 'a', text: 'Hi.', seconds: 4 })).toBe(4);
  });

  it('plays lines in order with a gap, then goes idle', () => {
    const d = new Dialogue();
    const heard: string[] = [];
    d.onLine = (line) => heard.push(line.text);
    expect(d.idle).toBe(true);
    d.say([
      { speaker: 'a', text: 'one', seconds: 1 },
      { speaker: 'b', text: 'two', seconds: 1 },
    ]);
    expect(d.current?.text).toBe('one');
    expect(d.queued).toBe(1);
    run(d, 1.1);
    expect(d.current).toBeNull();
    expect(d.idle).toBe(false);
    run(d, 0.2);
    expect(d.current?.text).toBe('two');
    run(d, 1.05);
    expect(d.idle).toBe(true);
    expect(heard).toEqual(['one', 'two']);
    expect(d.shown).toBe(2);
  });

  it('lines said during a gap wait for it; skip and clear', () => {
    const d = new Dialogue();
    d.say([{ speaker: 'a', text: 'one', seconds: 1 }]);
    d.skip();
    d.say([{ speaker: 'a', text: 'two', seconds: 1 }]);
    expect(d.current).toBeNull();
    run(d, DIALOGUE.gap + DT);
    expect(d.current?.text).toBe('two');
    expect(d.remaining).toBeGreaterThan(0.9);
    d.clear();
    expect(d.idle).toBe(true);
    expect(d.remaining).toBe(0);
  });
});
