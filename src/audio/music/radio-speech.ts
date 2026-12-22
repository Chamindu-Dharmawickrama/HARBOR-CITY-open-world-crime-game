import type { SpeechLibrary } from '../voice/speech-library';

/** One clip of a spoken radio line and the silence before it (s). */
export interface SpeechPart {
  readonly key: string;
  readonly gap: number;
}

export interface SongName {
  readonly title: string;
  readonly artist: string;
}

/**
 * Rendered voices for the stations' talk (built by the game from content): which clips read a
 * DJ link with these song names, an ident, an ad line. Null means the line is not rendered (the
 * radio falls back to its babble voice).
 */
export interface RadioSpeech {
  readonly library: SpeechLibrary;
  djLink(
    station: number,
    line: number,
    next: SongName | null,
    prev: SongName | null,
  ): readonly SpeechPart[] | null;
  ident(station: number): readonly SpeechPart[] | null;
  adLine(station: number, ad: number, line: number): readonly SpeechPart[] | null;
  /** The audio packs a station's talk uses (fetched when it is tuned in). */
  packs(station: number): readonly string[];
}

/** Air time of a part list (gaps included). */
export function partsSeconds(parts: readonly SpeechPart[], library: SpeechLibrary): number {
  let total = 0;
  for (const p of parts) total += p.gap + library.seconds(p.key);
  return total;
}
