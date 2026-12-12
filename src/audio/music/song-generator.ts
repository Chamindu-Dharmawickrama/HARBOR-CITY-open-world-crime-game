import { fnv1a32, hashCombine } from '../../core/hash';
import { Rng } from '../../core/rng';
import type { ChordGrammar, DrumPattern, MusicStyle, MusicTrack } from './music-style';
import { chordDegrees, degreeToMidi, SCALES, type ScaleName } from './theory';

export const STEPS_PER_BAR = 16;
export const PHRASE_BARS = 4;

export interface MusicNote {
  /** Absolute 16th-note step from the start of the song. */
  readonly step: number;
  /** Length in steps. */
  readonly length: number;
  readonly midi: number;
  /** 0..1. */
  readonly velocity: number;
  readonly track: MusicTrack;
}

export type SectionName = 'intro' | 'verse' | 'chorus' | 'break' | 'outro';

export interface SongSection {
  readonly name: SectionName;
  readonly startBar: number;
  readonly bars: number;
}

/** The first draws of a song: enough to know its length without generating the notes. */
export interface SongHeader {
  readonly seed: number;
  readonly styleId: string;
  readonly bpm: number;
  readonly swing: number;
  readonly root: number;
  readonly scale: ScaleName;
  readonly bars: number;
  readonly stepSeconds: number;
  readonly durationSeconds: number;
}

export interface Song extends SongHeader {
  /** Chord degree in each bar. */
  readonly progression: readonly number[];
  readonly sections: readonly SongSection[];
  /** Sorted by step. */
  readonly notes: readonly MusicNote[];
}

/** Drum placeholders (unpitched tracks still carry a MIDI number). */
const DRUM_MIDI: Partial<Record<MusicTrack, number>> = {
  kick: 36,
  snare: 38,
  hat: 42,
  openHat: 46,
  perc: 39,
};

/** Seconds of silence after the last bar (tails ring out before the next segment). */
const SONG_TAIL = 1.5;

function songRng(style: MusicStyle, seed: number): Rng {
  return new Rng(hashCombine(seed >>> 0, fnv1a32(style.id)));
}

function readHeader(style: MusicStyle, seed: number, rng: Rng): SongHeader {
  const bpm = rng.int(Math.ceil(style.tempo[0]), Math.floor(style.tempo[1]) + 1);
  const swing = rng.range(style.swing[0], style.swing[1]);
  const scale = rng.pick(style.scales);
  const root = rng.int(style.roots[0], style.roots[1] + 1);
  const minPhrases = Math.max(3, Math.ceil(style.bars[0] / PHRASE_BARS));
  const maxPhrases = Math.max(minPhrases, Math.floor(style.bars[1] / PHRASE_BARS));
  const bars = rng.int(minPhrases, maxPhrases + 1) * PHRASE_BARS;
  const stepSeconds = 60 / bpm / 4;
  return {
    seed,
    styleId: style.id,
    bpm,
    swing,
    root,
    scale,
    bars,
    stepSeconds,
    durationSeconds: bars * STEPS_PER_BAR * stepSeconds + SONG_TAIL,
  };
}

/** Tempo, key, length and duration of the song `seed` (cheap: no notes). */
export function songHeader(style: MusicStyle, seed: number): SongHeader {
  return readHeader(style, seed, songRng(style, seed));
}

/** Degrees from which a cadence degree is reachable in exactly `steps` transitions. */
function reachable(grammar: ChordGrammar, steps: number): Set<number> {
  let set = new Set<number>(grammar.cadence);
  for (let s = 0; s < steps; s++) {
    const prev = set;
    set = new Set<number>();
    for (let d = 0; d < 7; d++) {
      const options = grammar.next[d] ?? [];
      if (options.some(([to]) => prev.has(to))) set.add(d);
    }
  }
  return set;
}

function pickWeighted(rng: Rng, options: readonly (readonly [number, number])[]): number {
  let total = 0;
  for (const [, w] of options) total += w;
  let r = rng.next() * total;
  for (const [to, w] of options) {
    r -= w;
    if (r < 0) return to;
  }
  return options[options.length - 1][0];
}

/**
 * One phrase of `bars` bars as a chord degree per bar: opens on a start degree, follows the
 * grammar's transitions and lands on a cadence degree (planned with reachability, no retries).
 */
export function generatePhrase(grammar: ChordGrammar, bars: number, rng: Rng): number[] {
  // Chord lengths first, then the degrees.
  const lengths: number[] = [];
  let left = bars;
  while (left > 0) {
    const options = grammar.barsPerChord.filter((b) => b <= left);
    const length = options.length > 0 ? rng.pick(options) : left;
    lengths.push(length);
    left -= length;
  }
  const count = lengths.length;
  const degrees: number[] = [];
  const startOptions = grammar.start.filter((d) => reachable(grammar, count - 1).has(d));
  let current = rng.pick(startOptions.length > 0 ? startOptions : grammar.start);
  degrees.push(current);
  for (let i = 1; i < count; i++) {
    const target = reachable(grammar, count - 1 - i);
    const options = (grammar.next[current] ?? []).filter(([to]) => target.has(to));
    current = options.length > 0 ? pickWeighted(rng, options) : rng.pick(grammar.cadence);
    degrees.push(current);
  }
  const perBar: number[] = [];
  for (let i = 0; i < count; i++) for (let b = 0; b < lengths[i]; b++) perBar.push(degrees[i]);
  return perBar;
}

function sectionsFor(bars: number, rng: Rng): SongSection[] {
  const phrases = bars / PHRASE_BARS;
  const names: SectionName[] = ['intro'];
  const middle = phrases - 2;
  const breakAt = middle >= 4 ? 1 + rng.int(2, middle - 1) : -1;
  let chorus = false;
  for (let i = 1; i <= middle; i++) {
    if (i === breakAt) names.push('break');
    else {
      names.push(chorus ? 'chorus' : 'verse');
      chorus = !chorus;
    }
  }
  names.push('outro');
  return names.map((name, i) => ({ name, startBar: i * PHRASE_BARS, bars: PHRASE_BARS }));
}

const VELOCITY: Record<string, number> = { X: 1, x: 0.75, o: 0.4 };

interface Builder {
  notes: MusicNote[];
  push(step: number, length: number, midi: number, velocity: number, track: MusicTrack): void;
}

function builder(): Builder {
  const notes: MusicNote[] = [];
  return {
    notes,
    push(step, length, midi, velocity, track) {
      notes.push({ step, length: Math.max(1, length), midi, velocity, track });
    },
  };
}

function addDrums(b: Builder, pattern: DrumPattern, barStep: number, intensity: number): void {
  const tracks: [MusicTrack, string][] = [
    ['kick', pattern.kick],
    ['snare', pattern.snare],
    ['hat', pattern.hat],
    ['openHat', pattern.openHat],
    ['perc', pattern.perc],
  ];
  for (const [track, steps] of tracks) {
    for (let s = 0; s < STEPS_PER_BAR; s++) {
      const v = VELOCITY[steps[s] ?? '.'];
      if (v !== undefined) b.push(barStep + s, 1, DRUM_MIDI[track] ?? 36, v * intensity, track);
    }
  }
}

/** Length of a hit in a rhythm string: until the next non-'-' step (or the bar end). */
function holdLength(rhythm: string, s: number): number {
  let length = 1;
  while (s + length < STEPS_PER_BAR && rhythm[s + length] === '-') length++;
  return length;
}

/** Shifts a note into [low, low + 12) by whole octaves (keeps it in the scale). */
function fold(midi: number, low: number): number {
  let m = midi;
  while (m < low) m += 12;
  while (m >= low + 12) m -= 12;
  return m;
}

interface MotifNote {
  offset: number;
  length: number;
  /** Scale steps above the chord root. */
  contour: number;
}

function makeMotif(style: MusicStyle, rng: Rng): MotifNote[] {
  const m = style.melody;
  const span = m.motifBars * STEPS_PER_BAR;
  const notes: MotifNote[] = [];
  let contour = rng.int(0, 3) * 2;
  for (let s = 0; s < span; s += m.grid) {
    const strong = s % 8 === 0;
    if (!rng.chance(strong ? Math.min(1, m.density + 0.25) : m.density)) continue;
    contour = Math.max(-2, Math.min(9, contour + rng.int(-m.leap, m.leap + 1)));
    const length = Math.min(rng.pick(m.lengths), span - s);
    notes.push({ offset: s, length, contour });
  }
  if (notes.length === 0) notes.push({ offset: 0, length: STEPS_PER_BAR / 2, contour: 0 });
  return notes;
}

/** The nearest chord tone (scale degree) to `degree` for the chord on `chordRoot`. */
function nearestChordTone(degree: number, chordRoot: number, size: number): number {
  let best = degree;
  let bestD = Infinity;
  for (const tone of chordDegrees(chordRoot, size)) {
    for (const octave of [-7, 0, 7]) {
      const d = Math.abs(tone + octave - degree);
      if (d < bestD) {
        bestD = d;
        best = tone + octave;
      }
    }
  }
  return best;
}

/** A complete song for the style and seed: same inputs, same song, every time. */
export function generateSong(style: MusicStyle, seed: number): Song {
  const rng = songRng(style, seed);
  const header = readHeader(style, seed, rng);
  const scale = SCALES[header.scale];
  const g = style.grammar;
  const sections = sectionsFor(header.bars, rng);
  const verse = generatePhrase(g, PHRASE_BARS, rng);
  const chorus = generatePhrase(g, PHRASE_BARS, rng);
  const phraseFor: Record<SectionName, number[]> = {
    intro: verse,
    verse,
    chorus,
    break: chorus,
    outro: chorus,
  };
  const motifs = { verse: makeMotif(style, rng), chorus: makeMotif(style, rng) };
  const bassVerse = rng.pick(style.bass);
  const bassChorus = rng.pick(style.bass);
  const chordRhythm = rng.pick(style.chordRhythm);
  const fill = style.drums[style.drums.length - 1];
  const b = builder();
  const progression: number[] = [];

  for (const section of sections) {
    const phrase = phraseFor[section.name];
    const name = section.name;
    const groove = name === 'chorus' && style.drums.length > 2 ? style.drums[1] : style.drums[0];
    const motif = name === 'chorus' ? motifs.chorus : motifs.verse;
    for (let bar = 0; bar < section.bars; bar++) {
      const absBar = section.startBar + bar;
      const barStep = absBar * STEPS_PER_BAR;
      const degree = phrase[bar % phrase.length];
      progression.push(degree);
      const lastBar = bar === section.bars - 1;
      // Drums: none in the break, sparse intro, fills at phrase ends.
      if (name !== 'break' && !(name === 'intro' && bar < 2)) {
        const pattern = lastBar && name !== 'outro' && style.drums.length > 1 ? fill : groove;
        addDrums(b, pattern, barStep, name === 'intro' || name === 'outro' ? 0.75 : 1);
      }
      // Chords.
      const chord = chordDegrees(degree, g.size).map((d) =>
        fold(degreeToMidi(header.root + style.chordOctave, scale, d), header.root + style.chordOctave),
      );
      for (let s = 0; s < STEPS_PER_BAR; s++) {
        if (chordRhythm[s] !== 'X') continue;
        const length = holdLength(chordRhythm, s);
        for (const midi of chord) b.push(barStep + s, length, midi, 0.55, 'chord');
      }
      // Bass (not in the intro's first half).
      if (!(name === 'intro' && bar < 2)) {
        const pattern = name === 'chorus' ? bassChorus : bassVerse;
        for (let s = 0; s < STEPS_PER_BAR; s++) {
          const c = pattern[s] ?? '.';
          if (c === '.' || c === '-') continue;
          const tone = c === 'o' ? 0 : Number(c);
          const d = degree + 2 * Math.min(tone, g.size - 1);
          const midi = degreeToMidi(header.root, scale, d) + (c === 'o' ? 12 : 0);
          b.push(barStep + s, holdLength(pattern, s), midi, s % 4 === 0 ? 0.95 : 0.75, 'bass');
        }
      }
      // Arpeggio on the chord tones.
      if (style.arp && name !== 'break' && name !== 'outro') {
        const tones = chordDegrees(degree, Math.min(4, g.size));
        const up = [...tones, tones[0] + 7];
        const order = style.arp.pattern === 'up' ? up : [...up, ...up.slice(1, -1).reverse()];
        let k = 0;
        for (let s = 0; s < STEPS_PER_BAR; s += style.arp.rate) {
          const d = order[k++ % order.length];
          b.push(
            barStep + s,
            style.arp.rate,
            degreeToMidi(header.root + style.arp.octave, scale, d),
            0.5,
            'arp',
          );
        }
      }
      // Melody: the section's motif over the chord, varied by repetition.
      if (name === 'verse' || name === 'chorus') {
        const motifBars = style.melody.motifBars;
        const repeat = Math.floor(bar / motifBars);
        const within = (bar % motifBars) * STEPS_PER_BAR;
        for (const note of motif) {
          if (note.offset < within || note.offset >= within + STEPS_PER_BAR) continue;
          const s = note.offset - within;
          let contour = note.contour;
          if (repeat % 2 === 1) contour = 4 - contour; // inversion around the fifth
          let d = degree + contour;
          if (s % 8 === 0 || (repeat === 1 && lastBar)) d = nearestChordTone(d, degree, g.size);
          if (lastBar && note === motif[motif.length - 1]) d = degree; // phrase ending on the root
          const midi = degreeToMidi(header.root + style.melody.octave, scale, d);
          b.push(barStep + s, note.length, midi, s % 4 === 0 ? 0.85 : 0.68, 'lead');
        }
      }
    }
  }
  const notes = b.notes.sort((x, y) => x.step - y.step);
  return { ...header, progression, sections, notes };
}
