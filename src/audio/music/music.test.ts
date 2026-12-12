import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import type { MusicStyle } from './music-style';
import { generatePhrase, generateSong, songHeader, STEPS_PER_BAR } from './song-generator';
import { createSegment, describeSlot, segmentAt, type StationProgram } from './station-schedule';
import { chordMidi, degreeToMidi, inScale, keyName, midiToHz, romanNumeral, SCALES } from './theory';

/** A small test style (content styles are checked in content/radio.test.ts). */
const STYLE: MusicStyle = {
  id: 'test',
  tempo: [90, 100],
  swing: [0, 0.1],
  scales: ['minor', 'dorian'],
  roots: [40, 47],
  bars: [32, 48],
  grammar: {
    start: [0],
    next: {
      0: [
        [5, 3],
        [3, 2],
        [6, 1],
      ],
      2: [[6, 1]],
      3: [
        [4, 2],
        [0, 1],
      ],
      4: [[0, 1]],
      5: [
        [2, 1],
        [6, 2],
      ],
      6: [
        [0, 2],
        [4, 1],
      ],
    },
    cadence: [4, 6],
    size: 4,
    barsPerChord: [1, 2],
  },
  drums: [
    {
      kick: 'X.......X.......',
      snare: '....X.......X...',
      hat: 'x.x.x.x.x.x.x.x.',
      openHat: '................',
      perc: '................',
    },
    {
      kick: 'X.....X.X.......',
      snare: '....X.......X..o',
      hat: 'xxxxxxxxxxxxxxxx',
      openHat: '..............x.',
      perc: '................',
    },
    {
      kick: 'X.......X...X...',
      snare: '....X.......XxXX',
      hat: 'x.x.x.x.x.x.....',
      openHat: '................',
      perc: '................',
    },
  ],
  bass: ['0---..0.2---..o.', '0.0.0.0.2.2.1.1.'],
  chordRhythm: ['X---------------', '....X-......X-..'],
  chordOctave: 12,
  melody: { density: 0.5, grid: 2, motifBars: 2, leap: 2, octave: 24, lengths: [1, 2, 4] },
  arp: { rate: 2, pattern: 'updown', octave: 24 },
};

describe('music theory', () => {
  it('converts MIDI to Hz and names keys', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 9);
    expect(midiToHz(81)).toBeCloseTo(880, 9);
    expect(keyName(57, 'minor')).toBe('A minor');
    expect(keyName(63, 'dorian')).toBe('Eb dorian');
  });

  it('walks scale degrees across octaves and builds diatonic chords', () => {
    const major = SCALES.major;
    expect(degreeToMidi(60, major, 0)).toBe(60);
    expect(degreeToMidi(60, major, 7)).toBe(72);
    expect(degreeToMidi(60, major, -1)).toBe(59);
    expect(chordMidi(60, major, 0, 3)).toEqual([60, 64, 67]);
    expect(chordMidi(60, major, 4, 4)).toEqual([67, 71, 74, 77]);
    expect(romanNumeral(major, 0)).toBe('I');
    expect(romanNumeral(major, 1)).toBe('ii');
    expect(romanNumeral(SCALES.minor, 0)).toBe('i');
    expect(inScale(61, 60, major)).toBe(false);
    expect(inScale(47, 60, major)).toBe(true);
  });
});

describe('chord grammar', () => {
  it('opens on a start degree, moves only by allowed transitions and ends on a cadence', () => {
    const g = STYLE.grammar;
    for (let seed = 0; seed < 200; seed++) {
      const bars = generatePhrase(g, 4, new Rng(seed));
      expect(bars).toHaveLength(4);
      expect(g.start).toContain(bars[0]);
      expect(g.cadence).toContain(bars[3]);
      for (let i = 1; i < bars.length; i++) {
        if (bars[i] === bars[i - 1]) continue; // a chord held over two bars
        const allowed = (g.next[bars[i - 1]] ?? []).map(([to]) => to);
        expect(allowed).toContain(bars[i]);
      }
    }
  });
});

describe('song generator', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const a = generateSong(STYLE, 42);
    const b = generateSong(STYLE, 42);
    const c = generateSong(STYLE, 43);
    expect(a).toEqual(b);
    expect(JSON.stringify(a.notes)).not.toBe(JSON.stringify(c.notes));
  });

  it('keeps every pitched note in the key and the tempo in range', () => {
    for (let seed = 1; seed < 40; seed++) {
      const song = generateSong(STYLE, seed);
      expect(song.bpm).toBeGreaterThanOrEqual(STYLE.tempo[0]);
      expect(song.bpm).toBeLessThanOrEqual(STYLE.tempo[1]);
      expect(STYLE.scales).toContain(song.scale);
      const scale = SCALES[song.scale];
      for (const note of song.notes) {
        if (note.track === 'bass' || note.track === 'chord' || note.track === 'lead' || note.track === 'arp')
          expect(inScale(note.midi, song.root, scale), `${note.track} ${note.midi}`).toBe(true);
        expect(note.velocity).toBeGreaterThan(0);
        expect(note.velocity).toBeLessThanOrEqual(1);
      }
    }
  });

  it('has a structure: intro, verses and choruses, outro; notes sorted and inside the song', () => {
    const song = generateSong(STYLE, 7);
    expect(song.bars % 4).toBe(0);
    expect(song.bars).toBeGreaterThanOrEqual(32);
    expect(song.sections[0]?.name).toBe('intro');
    expect(song.sections[song.sections.length - 1]?.name).toBe('outro');
    expect(song.sections.some((s) => s.name === 'chorus')).toBe(true);
    expect(song.progression).toHaveLength(song.bars);
    for (let i = 1; i < song.notes.length; i++)
      expect(song.notes[i].step).toBeGreaterThanOrEqual(song.notes[i - 1].step);
    const last = song.notes[song.notes.length - 1];
    expect(last.step).toBeLessThan(song.bars * STEPS_PER_BAR);
    const tracks = new Set(song.notes.map((n) => n.track));
    for (const t of ['kick', 'snare', 'hat', 'bass', 'chord', 'lead', 'arp'])
      expect(tracks.has(t as never)).toBe(true);
    // The melody is motif-based: the rhythm of a verse's first motif returns in its second half.
    const verse = song.sections.find((s) => s.name === 'verse');
    if (!verse) throw new Error('no verse');
    const rhythm = (fromBar: number): number[] =>
      song.notes
        .filter((n) => n.track === 'lead' && n.step >= fromBar * 16 && n.step < (fromBar + 2) * 16)
        .map((n) => n.step - fromBar * 16);
    expect(rhythm(verse.startBar).length).toBeGreaterThan(0);
    expect(rhythm(verse.startBar + 2)).toEqual(rhythm(verse.startBar));
    expect(song.durationSeconds).toBeCloseTo(song.bars * 16 * song.stepSeconds + 1.5, 6);
  });

  it('reads the same header cheaply as the full song', () => {
    const song = generateSong(STYLE, 99);
    const header = songHeader(STYLE, 99);
    expect(header.bpm).toBe(song.bpm);
    expect(header.bars).toBe(song.bars);
    expect(header.root).toBe(song.root);
    expect(header.durationSeconds).toBe(song.durationSeconds);
  });
});

describe('station schedule', () => {
  const program: StationProgram = {
    style: STYLE,
    seed: 1234,
    rotation: ['ident', 'song', 'song', 'dj', 'song', 'ad'],
    djSeconds: [6, 8, 7],
    adSeconds: [14, 18],
    identSeconds: 4,
    offsetSeconds: 0,
  };

  it('derives the segment from the clock, the same however you get there', () => {
    const fresh = segmentAt(program, 600, createSegment());
    const cache = createSegment();
    segmentAt(program, 10, cache);
    segmentAt(program, 300, cache);
    const walked = segmentAt(program, 600, cache);
    expect(walked).toEqual(fresh);
    expect(fresh.startSeconds).toBeLessThanOrEqual(600);
    expect(fresh.startSeconds + fresh.durationSeconds).toBeGreaterThan(600);
  });

  it('plays the rotation back to back with songs of their generated length', () => {
    const seg = createSegment();
    let t = 0;
    for (let slot = 0; slot < 12; slot++) {
      describeSlot(program, slot, t, seg);
      expect(seg.kind).toBe(program.rotation[slot % program.rotation.length]);
      const at = segmentAt(program, t + 0.01, createSegment());
      expect(at.slot).toBe(slot);
      if (seg.kind === 'song') {
        expect(seg.song?.durationSeconds).toBe(seg.durationSeconds);
        expect(seg.durationSeconds).toBeGreaterThan(60);
      }
      if (seg.kind === 'dj') expect(program.djSeconds).toContain(seg.durationSeconds);
      t += seg.durationSeconds;
    }
  });

  it('offsets stations against each other', () => {
    const other = { ...program, offsetSeconds: 500 };
    expect(segmentAt(other, 100, createSegment()).startSeconds).toEqual(
      segmentAt(program, 600, createSegment()).startSeconds,
    );
  });
});
