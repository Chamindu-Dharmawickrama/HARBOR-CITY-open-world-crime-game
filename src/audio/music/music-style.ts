import type { ScaleName } from './theory';

/** Instrument tracks of a generated song. */
export const MUSIC_TRACKS = [
  'kick',
  'snare',
  'hat',
  'openHat',
  'perc',
  'bass',
  'chord',
  'lead',
  'arp',
] as const;
export type MusicTrack = (typeof MUSIC_TRACKS)[number];

/**
 * Chord grammar: a phrase opens on a `start` degree, moves by weighted `next` transitions and
 * closes on a `cadence` degree. Degrees are 0-based scale degrees (0 = I/i).
 */
export interface ChordGrammar {
  readonly start: readonly number[];
  /** next[degree] = [[toDegree, weight], …]. */
  readonly next: Readonly<Record<number, readonly (readonly [number, number])[]>>;
  readonly cadence: readonly number[];
  /** Notes per chord: 3 triads, 4 sevenths, 5 ninths. */
  readonly size: 3 | 4 | 5;
  /** Bars each chord lasts (picked per chord). */
  readonly barsPerChord: readonly number[];
}

/**
 * One bar of drums as 16-step strings: 'X' accent, 'x' hit, 'o' ghost, '.' rest.
 */
export interface DrumPattern {
  readonly kick: string;
  readonly snare: string;
  readonly hat: string;
  readonly openHat: string;
  readonly perc: string;
}

export interface MelodyStyle {
  /** Chance that a candidate step starts a note (0..1). */
  readonly density: number;
  /** Steps between note candidates (2 = 8ths, 1 = 16ths). */
  readonly grid: number;
  /** Motif length in bars. */
  readonly motifBars: 1 | 2;
  /** Largest scale-step leap inside a motif. */
  readonly leap: number;
  /** Semitones above the key root where the melody sits. */
  readonly octave: number;
  /** Note lengths in steps to pick from. */
  readonly lengths: readonly number[];
}

export interface ArpStyle {
  /** Steps per arpeggio note. */
  readonly rate: number;
  readonly pattern: 'up' | 'updown';
  /** Semitones above the key root. */
  readonly octave: number;
}

/** Everything that makes a station's music its own. Content defines one per station. */
export interface MusicStyle {
  readonly id: string;
  /** Beats per minute range. */
  readonly tempo: readonly [number, number];
  /** Swing: delay of every second 16th as a fraction of a step. */
  readonly swing: readonly [number, number];
  readonly scales: readonly ScaleName[];
  /** MIDI range of the key root (the bass octave). */
  readonly roots: readonly [number, number];
  /** Song length range in bars (rounded to 4-bar phrases). */
  readonly bars: readonly [number, number];
  readonly grammar: ChordGrammar;
  /** Grooves: [0] verse, [1] chorus, last = fill bar. */
  readonly drums: readonly DrumPattern[];
  /**
   * Bass bars as 16-step strings: '0'–'3' chord tone (root, third, fifth, seventh), 'o' root an
   * octave up, '-' hold, '.' rest.
   */
  readonly bass: readonly string[];
  /** Chord rhythm per bar: 'X' hit, '-' hold, '.' rest. */
  readonly chordRhythm: readonly string[];
  /** Semitones above the key root for chords. */
  readonly chordOctave: number;
  readonly melody: MelodyStyle;
  readonly arp: ArpStyle | null;
}
