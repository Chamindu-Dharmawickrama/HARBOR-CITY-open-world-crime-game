/** What three.js keeps count of for a compiled shader program. */
export interface CountedProgram {
  /** Materials that draw with it. At 0 three.js deletes the program. */
  usedTimes: number;
}

/**
 * Keeps compiled programs for good, by counting as one more user of each. Otherwise a program goes with
 * the last material that used it: the paint of near cars, compiled while loading, was gone again when no
 * car stood near the camera, and the first one that did froze the picture until it was compiled once more.
 */
export function keepPrograms(programs: readonly CountedProgram[], kept: WeakSet<CountedProgram>): void {
  for (const program of programs) {
    if (kept.has(program)) continue;
    kept.add(program);
    program.usedTimes++;
  }
}
