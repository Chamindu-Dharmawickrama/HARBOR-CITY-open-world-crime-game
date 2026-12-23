import { fillTemplate } from '../../audio/music/station-schedule';
import { voiceKey } from '../../audio/voice/voice-key';
import type { StationContent } from '../../content/radio';
import type { LexiconEntry } from '../../content/speech-lexicon';
import type { VoiceCastEntry } from '../../content/voice-cast';
import { fnv1a32 } from '../../core/hash';
import type { LineDef, MissionDef } from '../../missions/mission-def';
import { lexiconFingerprint } from './lexicon';

/**
 * The voice script: every line the game speaks, from the missions and the radio stations, as
 * (speaker, text) pairs grouped into audio packs. `npm run voices` renders it; the game looks
 * clips up by `voiceKey(speaker, text)`; the coverage test checks the two agree.
 *
 * Radio DJ links name generated songs, so a link is split around its {next}/{prev} names:
 * the text parts are clips of their own, and every song title and "by <artist>" of a station is
 * a short clip that the radio plays between them.
 */
export interface VoiceLine {
  readonly key: string;
  readonly speaker: string;
  readonly text: string;
  /** The audio file the clip is stored in (one per mission, two per station). */
  readonly pack: string;
  /** Delivery speed relative to the speaker's (song names are read a little slower). */
  readonly pace?: number;
}

export const djSpeaker = (station: string): string => `dj:${station}`;
export const announcerSpeaker = (station: string): string => `announcer:${station}`;
export const missionPack = (mission: string): string => `mission-${mission}`;
export const stationPack = (station: string): string => `radio-${station}`;
export const namesPack = (station: string): string => `radio-${station}-names`;

/** What a DJ says for {next} with no song ahead, and for {prev} before the first song. */
export const NO_NEXT = 'more music';
export const NO_PREV = 'that one';
export const byArtist = (artist: string): string => `by ${artist}`;
export const songTitle = (first: string, second: string): string => `${first} ${second}`;

/**
 * Song titles and artists are read at this share of the DJ's speed: on its own a two-word name
 * comes out rushed (the model has no sentence to pace it), and a DJ leans on a name anyway.
 */
export const NAME_PACE = 0.9;

/** Pauses before a part of a DJ link, from the punctuation in front of it (s). */
export const PART_GAP = { sentence: 0.26, comma: 0.12, word: 0.05, name: 0.04 } as const;

export type DjPart =
  | { readonly kind: 'text'; readonly text: string; readonly gap: number }
  | { readonly kind: 'next' | 'prev'; readonly gap: number };

function gapOf(punctuation: string): number {
  if (/[.!?…]/.test(punctuation)) return PART_GAP.sentence;
  if (/[,;:—–-]/.test(punctuation)) return PART_GAP.comma;
  return PART_GAP.word;
}

/**
 * A DJ link split around its song names. {station} and {dj} are filled in; text parts keep
 * their own final punctuation (it shapes the intonation), punctuation in front of a part only
 * sets the pause before it.
 */
export function djLinkParts(template: string, content: StationContent): DjPart[] {
  const filled = fillTemplate(template, { station: content.name, dj: content.dj.name });
  const parts: DjPart[] = [];
  let between = '';
  for (const piece of filled.split(/(\{next\}|\{prev\})/)) {
    if (piece === '{next}' || piece === '{prev}') {
      parts.push({
        kind: piece === '{next}' ? 'next' : 'prev',
        gap: parts.length === 0 ? 0 : gapOf(between),
      });
      between = '';
      continue;
    }
    const lead = /^[^\p{L}\p{N}]*/u.exec(piece)?.[0] ?? '';
    const text = piece.slice(lead.length).trim();
    between += lead;
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    parts.push({ kind: 'text', text, gap: parts.length === 0 ? 0 : gapOf(between) });
    between = /[^\p{L}\p{N}]*$/u.exec(text)?.[0] ?? '';
  }
  return parts;
}

/** The station ident as read over the jingle. */
export function identText(content: StationContent): string {
  return fillTemplate(content.ident, { station: content.name, dj: content.dj.name });
}

/** Every song title a station's generator can name. */
export function songTitles(content: StationContent): string[] {
  const { first, second } = content.titles;
  return first.flatMap((a) => second.map((b) => songTitle(a, b)));
}

/** Every line a mission can say (a deep walk: steps, triggers, cutscene shots, checkpoints, fail rules). */
export function missionLines(def: MissionDef): LineDef[] {
  const out: LineDef[] = [];
  const seen = new Set<object>();
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    const o = value as Record<string, unknown>;
    // `say` actions, and the lines of cutscene shots (the objects with a camera).
    if ((o['kind'] === 'say' || 'camera' in o) && Array.isArray(o['lines']))
      out.push(...(o['lines'] as LineDef[]));
    for (const item of Object.values(o)) walk(item);
  };
  walk(def);
  return out;
}

/** The whole script, each (speaker, text) once, in mission then station order. */
export function voiceScript(
  missions: readonly MissionDef[],
  stations: readonly StationContent[],
): VoiceLine[] {
  const out: VoiceLine[] = [];
  const seen = new Set<string>();
  const add = (speaker: string, text: string, pack: string, pace = 1): void => {
    const key = voiceKey(speaker, text);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(pace === 1 ? { key, speaker, text, pack } : { key, speaker, text, pack, pace });
  };
  for (const m of missions)
    for (const line of missionLines(m)) add(line.speaker, line.text, missionPack(m.id));
  for (const s of stations) {
    const dj = djSpeaker(s.id);
    const pack = stationPack(s.id);
    add(dj, identText(s), pack);
    let names = false;
    for (const template of s.dj.lines)
      for (const part of djLinkParts(template, s)) {
        if (part.kind === 'text') add(dj, part.text, pack);
        else names = true;
      }
    for (const ad of s.ads) for (const line of ad.lines) add(announcerSpeaker(s.id), line, pack);
    if (!names) continue;
    const np = namesPack(s.id);
    for (const title of songTitles(s)) add(dj, title, np, NAME_PACE);
    for (const artist of s.artists) add(dj, byArtist(artist), np, NAME_PACE);
    add(dj, NO_NEXT, np);
    add(dj, NO_PREV, np);
  }
  return out;
}

/** A cast entry, hashed (recasting a speaker makes their lines stale). */
export function castFingerprint(entry: VoiceCastEntry): string {
  const parts = [entry.voice, entry.blend?.voice ?? '', entry.blend?.share ?? 0, entry.speed];
  return fnv1a32(JSON.stringify(parts)).toString(16).padStart(8, '0');
}

/** What a rendered clip was made from besides its text: the speaker's voice, the lexicon, the pace. */
export function lineFingerprint(
  line: Pick<VoiceLine, 'speaker' | 'text' | 'pace'>,
  cast: Readonly<Record<string, VoiceCastEntry>>,
  lexicon: readonly LexiconEntry[],
): string {
  const entry = cast[line.speaker];
  const base = `${entry ? castFingerprint(entry) : 'uncast'}:${lexiconFingerprint(line.text, lexicon)}`;
  return line.pace === undefined || line.pace === 1 ? base : `${base}:${line.pace}`;
}
