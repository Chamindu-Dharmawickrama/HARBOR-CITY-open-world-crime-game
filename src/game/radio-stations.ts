import type { RadioStationSetup } from '../audio/music/radio';
import {
  adSeconds,
  AD_JINGLE_SECONDS,
  fillTemplate,
  speechSeconds,
  type StationProgram,
} from '../audio/music/station-schedule';
import { voiceProfile } from '../audio/voice/babble';
import type { StationContent } from '../content/radio';
import { hashCombine } from '../core/hash';

/** Air time of an ident: the jingle, then the line (s). */
export function identSeconds(content: StationContent): number {
  return (
    AD_JINGLE_SECONDS * 0.4 +
    speechSeconds(fillTemplate(content.ident, { station: content.name, dj: content.dj.name })) +
    1
  );
}

/** Air time of a DJ link: placeholders are filled with typical lengths, plus breathing room. */
export function djSeconds(line: string, content: StationContent): number {
  const typical = {
    next: '"Neon Overpass" by Chrome Lagoon',
    prev: '"Neon Overpass" by Chrome Lagoon',
    station: content.name,
    dj: content.dj.name,
  };
  return speechSeconds(fillTemplate(line, typical)) + 1.2;
}

export function stationProgram(content: StationContent): StationProgram {
  return {
    style: content.style,
    seed: content.seed,
    rotation: content.rotation,
    djSeconds: content.dj.lines.map((line) => djSeconds(line, content)),
    adSeconds: content.ads.map((ad) => adSeconds(ad.lines)),
    identSeconds: identSeconds(content),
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
    title: `${first[a % first.length]} ${second[b % second.length]}`,
    artist: content.artists[c % content.artists.length],
  };
}

/** Radio setups for the audio engine from station content. */
export function buildStations(stations: readonly StationContent[]): RadioStationSetup[] {
  return stations.map((content) => ({
    id: content.id,
    name: content.name,
    program: stationProgram(content),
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
