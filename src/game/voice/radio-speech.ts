import type { RadioSpeech, SongName, SpeechPart } from '../../audio/music/radio-speech';
import type { SpeechLibrary } from '../../audio/voice/speech-library';
import { voiceKey } from '../../audio/voice/voice-key';
import type { StationContent } from '../../content/radio';
import {
  announcerSpeaker,
  byArtist,
  djLinkParts,
  djSpeaker,
  identText,
  namesPack,
  NO_NEXT,
  NO_PREV,
  PART_GAP,
  stationPack,
  type DjPart,
} from './voice-script';

/**
 * The stations' rendered talk for the radio: DJ links as their text clips with the song title
 * and "by <artist>" clips spliced in, idents, ad lines. A line with any clip missing is null (the
 * radio reads it with its babble voice).
 */
export function createRadioSpeech(stations: readonly StationContent[], library: SpeechLibrary): RadioSpeech {
  const links: DjPart[][][] = stations.map((s) => s.dj.lines.map((t) => djLinkParts(t, s)));
  const clip = (speaker: string, text: string, gap: number): SpeechPart | null => {
    const key = voiceKey(speaker, text);
    return library.has(key) ? { key, gap } : null;
  };
  const all = (parts: readonly (SpeechPart | null)[]): SpeechPart[] | null =>
    parts.every((p) => p !== null) ? (parts as SpeechPart[]) : null;
  const name = (dj: string, song: SongName | null, fallback: string, gap: number): (SpeechPart | null)[] =>
    song
      ? [clip(dj, song.title, gap), clip(dj, byArtist(song.artist), PART_GAP.name)]
      : [clip(dj, fallback, gap)];
  return {
    library,
    djLink: (station, line, next, prev) => {
      const s = stations[station];
      const parts = links[station]?.[line];
      if (!s || !parts) return null;
      const dj = djSpeaker(s.id);
      const out: (SpeechPart | null)[] = [];
      for (const p of parts) {
        if (p.kind === 'text') out.push(clip(dj, p.text, p.gap));
        else if (p.kind === 'next') out.push(...name(dj, next, NO_NEXT, p.gap));
        else out.push(...name(dj, prev, NO_PREV, p.gap));
      }
      return all(out);
    },
    ident: (station) => {
      const s = stations[station];
      return s ? all([clip(djSpeaker(s.id), identText(s), 0)]) : null;
    },
    adLine: (station, ad, line) => {
      const s = stations[station];
      const text = s?.ads[ad]?.lines[line];
      return s && text !== undefined ? all([clip(announcerSpeaker(s.id), text, 0)]) : null;
    },
    packs: (station) => {
      const s = stations[station];
      return s ? [stationPack(s.id), namesPack(s.id)] : [];
    },
  };
}
