import { describe, expect, it } from 'vitest';
import { generatePhrase, generateSong, songHeader } from '../audio/music/song-generator';
import { createSegment, segmentAt } from '../audio/music/station-schedule';
import { inScale, SCALES } from '../audio/music/theory';
import { Rng } from '../core/rng';
import { buildStations, songName, stationProgram } from '../game/radio-stations';
import { RADIO_STATIONS } from './radio';

/** Tempo bands the three formats must stay inside (synthwave, lo-fi jazz-hop, dub). */
const TEMPO_BANDS: Readonly<Record<string, readonly [number, number]>> = {
  neon: [90, 125],
  driftwood: [68, 92],
  deepharbor: [60, 82],
};

describe('radio stations', () => {
  it('are three distinct stations with unique ids, names, seeds and programme offsets', () => {
    expect(RADIO_STATIONS.map((s) => s.name)).toEqual(['NEON 88.3', 'DRIFTWOOD 94.1', 'DEEP HARBOR 102.7']);
    for (const key of ['id', 'seed', 'offsetSeconds'] as const)
      expect(new Set(RADIO_STATIONS.map((s) => s[key])).size).toBe(RADIO_STATIONS.length);
  });

  for (const station of RADIO_STATIONS) {
    describe(station.name, () => {
      it('keeps its tempo range inside the format band and every song in it', () => {
        const band = TEMPO_BANDS[station.id];
        expect(band).toBeDefined();
        expect(station.style.tempo[0]).toBeGreaterThanOrEqual(band[0]);
        expect(station.style.tempo[1]).toBeLessThanOrEqual(band[1]);
        for (let seed = 0; seed < 60; seed++) {
          const header = songHeader(station.style, seed * 7919);
          expect(header.bpm).toBeGreaterThanOrEqual(station.style.tempo[0]);
          expect(header.bpm).toBeLessThanOrEqual(station.style.tempo[1]);
        }
      });

      it('writes valid songs: in key, sorted, between 1.5 and 6 minutes, header matching the song', () => {
        for (let seed = 1; seed <= 12; seed++) {
          const song = generateSong(station.style, seed * 104729);
          const header = songHeader(station.style, seed * 104729);
          expect(song.durationSeconds).toBe(header.durationSeconds);
          expect(song.durationSeconds).toBeGreaterThan(90);
          expect(song.durationSeconds).toBeLessThan(360);
          const scale = SCALES[song.scale];
          let last = -1;
          for (const note of song.notes) {
            expect(note.step).toBeGreaterThanOrEqual(last);
            last = note.step;
            if (
              note.track === 'bass' ||
              note.track === 'chord' ||
              note.track === 'lead' ||
              note.track === 'arp'
            )
              expect(inScale(note.midi, song.root, scale)).toBe(true);
          }
          // Every instrument of the style plays.
          const tracks = new Set(song.notes.map((n) => n.track));
          for (const track of ['kick', 'snare', 'hat', 'bass', 'chord', 'lead'] as const)
            expect(tracks.has(track)).toBe(true);
          if (station.style.arp) expect(tracks.has('arp')).toBe(true);
        }
      });

      it('has a chord grammar whose phrases always open on a start degree and land on a cadence', () => {
        const g = station.style.grammar;
        for (const [from, options] of Object.entries(g.next)) {
          expect(Number(from)).toBeGreaterThanOrEqual(0);
          expect(Number(from)).toBeLessThan(7);
          for (const [to, weight] of options) {
            expect(to).toBeGreaterThanOrEqual(0);
            expect(to).toBeLessThan(7);
            expect(weight).toBeGreaterThan(0);
          }
        }
        for (let seed = 0; seed < 200; seed++) {
          const bars = generatePhrase(g, 4, new Rng(seed));
          expect(g.start).toContain(bars[0]);
          expect(g.cadence).toContain(bars[3]);
        }
      });

      it('has a programme with DJ links, ads and idents, the same at the same clock time', () => {
        const program = stationProgram(station);
        expect(program.rotation).toContain('song');
        expect(program.rotation).toContain('dj');
        expect(program.rotation).toContain('ad');
        expect(program.djSeconds.length).toBeGreaterThanOrEqual(4);
        expect(station.ads.length).toBeGreaterThanOrEqual(4);
        for (const seconds of [...program.djSeconds, ...program.adSeconds, program.identSeconds]) {
          expect(seconds).toBeGreaterThan(2);
          expect(seconds).toBeLessThan(30);
        }
        const a = segmentAt(program, 5000, createSegment());
        const b = segmentAt(program, 5000, createSegment());
        expect(a).toEqual(b);
        expect(a.startSeconds).toBeLessThanOrEqual(5000 + program.offsetSeconds);
        expect(a.startSeconds + a.durationSeconds).toBeGreaterThan(5000 + program.offsetSeconds);
      });

      it('names songs deterministically from its own word lists', () => {
        const name = songName(station, 1234);
        expect(songName(station, 1234)).toEqual(name);
        expect(station.artists).toContain(name.artist);
        const [first, ...rest] = name.title.split(' ');
        expect(station.titles.first).toContain(first);
        expect(station.titles.second).toContain(rest.join(' '));
      });
    });
  }

  it('builds audio-engine station setups with distinct DJ voices', () => {
    const setups = buildStations(RADIO_STATIONS);
    expect(setups).toHaveLength(3);
    const pitches = new Set(setups.map((s) => Math.round(s.djVoice.pitch)));
    expect(pitches.size).toBe(3);
    for (const s of setups) expect(s.songName(99).title.length).toBeGreaterThan(3);
  });
});
