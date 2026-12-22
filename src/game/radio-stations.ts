import type { RadioStationSetup } from '../audio/music/radio';
import {
  adSeconds,
  AD_JINGLE_SECONDS,
  AD_LINE_GAP,
  fillTemplate,
  speechSeconds,
  type StationProgram,
} from '../audio/music/station-schedule';
import { voiceProfile } from '../audio/voice/babble';
import type { StationContent } from '../content/radio';
import { hashCombine } from '../core/hash';
import {
  announcerSpeaker,
  byArtist,
  djLinkParts,
  djSpeaker,
  identText,
  NO_NEXT,
  NO_PREV,
  PART_GAP,
  songTitle,
  songTitles,
} from './voice/voice-script';

/** Length of a rendered clip of (speaker, text) in seconds, or undefined when there is none. */
export type ClipSeconds = (speaker: string, text: string) => number | undefined;

/** Where the voice starts in a DJ segment, and the breathing room after it (s). */
const DJ_LEAD = 0.3;
const DJ_TAIL = 1;
/** Ident: the line starts this far into the jingle; room after it (s). */
const IDENT_LEAD = 0.6;
const IDENT_TAIL = 1;
const AD_TAIL = 0.6;

/** The longest a station's DJ takes to say a {next} / {prev} song name (s), if all are rendered. */
function longestNames(content: StationContent, seconds: ClipSeconds): { next: number; prev: number } | null {
  const dj = djSpeaker(content.id);
  const longest = (texts: readonly string[]): number | null => {
    let max = 0;
    for (const t of texts) {
      const s = seconds(dj, t);
      if (s === undefined) return null;
      max = Math.max(max, s);
    }
    return max;
  };
  const title = longest(songTitles(content));
  const artist = longest(content.artists.map(byArtist));
  const none = longest([NO_NEXT]);
  const first = longest([NO_PREV]);
  if (title === null || artist === null || none === null || first === null) return null;
  const song = title + PART_GAP.name + artist;
  return { next: Math.max(song, none), prev: Math.max(song, first) };
}

/** Air time of an ident: the jingle, then the line (s). */
export function identSeconds(content: StationContent, seconds?: ClipSeconds): number {
  const voiced = seconds?.(djSpeaker(content.id), identText(content));
  if (voiced !== undefined) return IDENT_LEAD + voiced + IDENT_TAIL;
  return (
    AD_JINGLE_SECONDS * 0.4 +
    speechSeconds(fillTemplate(content.ident, { station: content.name, dj: content.dj.name })) +
    1
  );
}

/**
 * Air time of a DJ link. Voiced: the clips with the station's longest song name in each name
 * slot; otherwise placeholders filled with typical lengths. Plus breathing room either way.
 */
export function djSeconds(line: string, content: StationContent, seconds?: ClipSeconds): number {
  const typical = {
    next: `"${songTitle('Neon', 'Overpass')}" by Chrome Lagoon`,
    prev: `"${songTitle('Neon', 'Overpass')}" by Chrome Lagoon`,
    station: content.name,
    dj: content.dj.name,
  };
  const estimate = speechSeconds(fillTemplate(line, typical)) + 1.2;
  const names = seconds ? longestNames(content, seconds) : null;
  if (!seconds || !names) return estimate;
  let total = DJ_LEAD + DJ_TAIL;
  for (const part of djLinkParts(line, content)) {
    total += part.gap;
    if (part.kind !== 'text') {
      total += part.kind === 'next' ? names.next : names.prev;
      continue;
    }
    const s = seconds(djSpeaker(content.id), part.text);
    if (s === undefined) return estimate;
    total += s;
  }
  return total;
}

/** Air time of an ad: the jingle, then its lines (voiced when every line is rendered). */
export function voicedAdSeconds(
  lines: readonly string[],
  content: StationContent,
  seconds?: ClipSeconds,
): number {
  if (!seconds) return adSeconds(lines);
  let total = AD_JINGLE_SECONDS + AD_TAIL;
  for (const line of lines) {
    const s = seconds(announcerSpeaker(content.id), line);
    if (s === undefined) return adSeconds(lines);
    total += s + AD_LINE_GAP;
  }
  return total;
}

/** A station's programme; with `seconds`, talk segments are as long as their rendered voices. */
export function stationProgram(content: StationContent, seconds?: ClipSeconds): StationProgram {
  return {
    style: content.style,
    seed: content.seed,
    rotation: content.rotation,
    djSeconds: content.dj.lines.map((line) => djSeconds(line, content, seconds)),
    adSeconds: content.ads.map((ad) => voicedAdSeconds(ad.lines, content, seconds)),
    identSeconds: identSeconds(content, seconds),
    offsetSeconds: content.offsetSeconds,
  };
}

/** Song title and artist for a song seed (picked from the station's word lists). */
export function songName(content: StationContent, seed: number): { title: string; artist: string } {
  const a = hashCombine(seed >>> 0, 1) >>> 0;
  const b = hashCombine(seed >>> 0, 2) >>> 0;
  const c = hashCombine(seed >>> 0, 3) >>> 0;
  const { first, second } = content.titles;
  return {
    title: songTitle(first[a % first.length], second[b % second.length]),
    artist: content.artists[c % content.artists.length],
  };
}

/** Radio setups for the audio engine from station content (talk timed by `seconds` if given). */
export function buildStations(
  stations: readonly StationContent[],
  seconds?: ClipSeconds,
): RadioStationSetup[] {
  return stations.map((content) => ({
    id: content.id,
    name: content.name,
    program: stationProgram(content, seconds),
    sound: content.sound,
    djName: content.dj.name,
    djVoice: voiceProfile(`dj:${content.id}`, content.dj.voice),
    djLines: content.dj.lines,
    ads: content.ads,
    announcer: voiceProfile(`announcer:${content.id}`, content.announcer),
    ident: content.ident,
    songName: (seed: number) => songName(content, seed),
  }));
}
