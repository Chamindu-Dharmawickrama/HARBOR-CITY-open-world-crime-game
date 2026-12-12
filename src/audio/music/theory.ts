/** Music theory helpers: scales, diatonic chords, MIDI ↔ Hz. Pure. */

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
} as const satisfies Record<string, readonly number[]>;

export type ScaleName = keyof typeof SCALES;

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** "A minor", "Eb dorian". */
export function keyName(root: number, scale: ScaleName): string {
  return `${NOTE_NAMES[((root % 12) + 12) % 12]} ${scale}`;
}

/**
 * MIDI note of a scale degree (0-based; negative or ≥ 7 wrap into other octaves) above `root`.
 */
export function degreeToMidi(root: number, scale: readonly number[], degree: number): number {
  const n = scale.length;
  const octave = Math.floor(degree / n);
  const index = degree - octave * n;
  return root + octave * 12 + scale[index];
}

/** True if `midi` belongs to the scale on `root` (any octave). */
export function inScale(midi: number, root: number, scale: readonly number[]): boolean {
  const pc = (((midi - root) % 12) + 12) % 12;
  return scale.includes(pc);
}

/** Diatonic chord on `degree`: `size` notes stacked in thirds (3 triad, 4 seventh, 5 ninth). */
export function chordDegrees(degree: number, size: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < size; i++) out.push(degree + i * 2);
  return out;
}

/** MIDI notes of the diatonic chord on `degree` (root position from the scale root). */
export function chordMidi(root: number, scale: readonly number[], degree: number, size: number): number[] {
  return chordDegrees(degree, size).map((d) => degreeToMidi(root, scale, d));
}

/** Roman numeral of a degree for display (upper case = major third above the chord root). */
export function romanNumeral(scale: readonly number[], degree: number): string {
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const d = ((degree % 7) + 7) % 7;
  const third = degreeToMidi(0, scale, d + 2) - degreeToMidi(0, scale, d);
  const name = numerals[d] ?? '?';
  return third === 4 ? name : name.toLowerCase();
}
