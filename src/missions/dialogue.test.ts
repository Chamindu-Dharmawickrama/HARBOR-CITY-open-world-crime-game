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

  it('a voiced line stays up until its voice is heard out, never shorter than reading it', () => {
    const voice = (seconds: number) => () => seconds;
    const line = { speaker: 'a', text: 'Short.' };
    expect(lineDuration(line, voice(4.2))).toBeCloseTo(4.2 + DIALOGUE.voiceTail);
    // A quick voice does not cut the reading time.
    expect(lineDuration(line, voice(0.5))).toBe(DIALOGUE.min);
    // A long voice goes past the reading cap.
    const long = { speaker: 'a', text: 'x'.repeat(500) };
    expect(lineDuration(long, voice(9))).toBeCloseTo(9 + DIALOGUE.voiceTail);
    // No clip: reading time; an explicit time wins over both.
    expect(lineDuration(line, () => undefined)).toBe(DIALOGUE.min);
    expect(lineDuration({ ...line, seconds: 3 }, voice(8))).toBe(3);
    const d = new Dialogue(voice(5));
    let shownFor = 0;
    d.onLine = (_line, seconds) => (shownFor = seconds);
    d.say([line]);
    expect(shownFor).toBeCloseTo(5 + DIALOGUE.voiceTail);
  });

  it('reports a line cut short (its voice must stop), not one that ran its course', () => {
    const d = new Dialogue();
    const stopped: string[] = [];
    d.onStop = (line) => stopped.push(line.text);
    d.say([
      { speaker: 'a', text: 'one', seconds: 1 },
      { speaker: 'a', text: 'two', seconds: 1 },
    ]);
    run(d, 1.1);
    expect(stopped).toEqual([]);
    run(d, 0.3);
    expect(d.current?.text).toBe('two');
    d.clear();
    expect(stopped).toEqual(['two']);
    d.clear();
    d.say([{ speaker: 'a', text: 'three', seconds: 1 }]);
    d.skip();
    expect(stopped).toEqual(['two', 'three']);
  });
});
