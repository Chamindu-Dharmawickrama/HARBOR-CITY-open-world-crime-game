import { describe, expect, it } from 'vitest';
import { keepPrograms, type CountedProgram } from './kept-programs';

/** What three.js does when a material is disposed. */
function release(programs: CountedProgram[], program: CountedProgram): void {
  if (--program.usedTimes === 0) programs.splice(programs.indexOf(program), 1);
}

describe('keepPrograms', () => {
  it('keeps a program after its last material is gone', () => {
    const paint: CountedProgram = { usedTimes: 1 };
    const programs = [paint];
    keepPrograms(programs, new WeakSet());
    release(programs, paint);
    expect(programs).toEqual([paint]);
  });

  it('counts each program only once, however often it is asked', () => {
    const paint: CountedProgram = { usedTimes: 2 };
    const kept = new WeakSet<CountedProgram>();
    keepPrograms([paint], kept);
    keepPrograms([paint], kept);
    expect(paint.usedTimes).toBe(3);
  });
});
