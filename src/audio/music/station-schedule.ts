import { hashCombine } from '../../core/hash';
import type { MusicStyle } from './music-style';
import { songHeader, type SongHeader } from './song-generator';

export type SegmentKind = 'song' | 'dj' | 'ad' | 'ident';

/** Seconds a spoken radio line takes on air (subtitle time and babble budget). */
export function speechSeconds(text: string): number {
  return 1 + 0.06 * text.length;
}

/** Air time of a jingle before an ad's first line (s). */
export const AD_JINGLE_SECONDS = 1.8;
/** Gap between an ad's lines (s). */
export const AD_LINE_GAP = 0.35;

/** Air time of an ad read as these lines. */
export function adSeconds(lines: readonly string[]): number {
  let total = AD_JINGLE_SECONDS + 0.6;
  for (const line of lines) total += speechSeconds(line) + AD_LINE_GAP;
  return total;
}

/** Fills `{name}` placeholders from `values` (unknown names are left as they are). */
export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

/**
 * A station's programme: a rotation of segment kinds played back to back forever. Every slot is
 * derived from the station seed and its index, so the programme is the same whenever (and
 * however often) you tune in: the position comes from the game clock alone.
 */
export interface StationProgram {
  readonly style: MusicStyle;
  readonly seed: number;
  readonly rotation: readonly SegmentKind[];
  /** Length (s) of each DJ link and each ad, from their text. */
  readonly djSeconds: readonly number[];
  readonly adSeconds: readonly number[];
  readonly identSeconds: number;
  /** Station clock offset (s) so stations are not in step with each other. */
  readonly offsetSeconds: number;
}

export interface ScheduledSegment {
  kind: SegmentKind;
  /** Slot number since the station's clock zero. */
  slot: number;
  /** Seed of the slot (song seed; picks the DJ line / ad). */
  seed: number;
  /** Which DJ line or ad (−1 for songs and idents). */
  item: number;
  startSeconds: number;
  durationSeconds: number;
  /** Song header (null for other kinds). */
  song: SongHeader | null;
}

export function createSegment(): ScheduledSegment {
  return { kind: 'ident', slot: -1, seed: 0, item: -1, startSeconds: 0, durationSeconds: 0, song: null };
}

/** Fills `out` with slot `slot` that starts at `startSeconds`. */
export function describeSlot(
  program: StationProgram,
  slot: number,
  startSeconds: number,
  out: ScheduledSegment,
): ScheduledSegment {
  const kind = program.rotation[slot % program.rotation.length];
  const seed = hashCombine(program.seed, slot + 1);
  out.kind = kind;
  out.slot = slot;
  out.seed = seed;
  out.startSeconds = startSeconds;
  out.song = null;
  out.item = -1;
  switch (kind) {
    case 'song':
      out.song = songHeader(program.style, seed);
      out.durationSeconds = out.song.durationSeconds;
      break;
    case 'dj':
      out.item = program.djSeconds.length > 0 ? seed % program.djSeconds.length : -1;
      out.durationSeconds = out.item >= 0 ? program.djSeconds[out.item] : 1;
      break;
    case 'ad':
      out.item = program.adSeconds.length > 0 ? seed % program.adSeconds.length : -1;
      out.durationSeconds = out.item >= 0 ? program.adSeconds[out.item] : 1;
      break;
    case 'ident':
      out.durationSeconds = program.identSeconds;
      break;
  }
  return out;
}

/**
 * The segment playing at station time `clockSeconds` (the game clock; the programme offset is
 * added here). `out` doubles as a cache: if it already holds an earlier slot of this programme
 * the walk continues from there instead of from slot 0.
 */
export function segmentAt(
  program: StationProgram,
  clockSeconds: number,
  out: ScheduledSegment,
): ScheduledSegment {
  const t = Math.max(0, clockSeconds + program.offsetSeconds);
  let slot = 0;
  let start = 0;
  if (out.slot >= 0 && out.startSeconds <= t) {
    slot = out.slot;
    start = out.startSeconds;
  }
  for (let guard = 0; guard < 100000; guard++) {
    describeSlot(program, slot, start, out);
    if (t < start + out.durationSeconds) return out;
    start += out.durationSeconds;
    slot++;
  }
  return out;
}
