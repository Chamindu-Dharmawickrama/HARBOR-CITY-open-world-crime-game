import { describe, expect, it } from 'vitest';
import { voiceKey } from '../../audio/voice/voice-key';
import type { SpeechCatalog } from '../../audio/voice/speech-library';
import { SpeechLibrary } from '../../audio/voice/speech-library';
import { MISSIONS } from '../../content/missions/catalog';
import { STORY_CHARACTERS } from '../../content/missions/characters';
import { RADIO_STATIONS } from '../../content/radio';
import { VOICE_CAST } from '../../content/voice-cast';
import type { MissionDef } from '../../missions/mission-def';
import { createRadioSpeech } from './radio-speech';
import {
  byArtist,
  djLinkParts,
  djSpeaker,
  missionLines,
  NO_NEXT,
  PART_GAP,
  songTitles,
  voiceScript,
} from './voice-script';

const NEON = RADIO_STATIONS[0];
const NO_DECODE = { decodeAudioData: () => Promise.reject(new Error('not decoded in this test')) };

describe('voice script', () => {
  it('splits a DJ link around its song names, with pauses from the punctuation', () => {
    const parts = djLinkParts('That was {prev}. Coming up, {next}. On {station}.', NEON);
    expect(parts).toEqual([
      { kind: 'text', text: 'That was', gap: 0 },
      { kind: 'prev', gap: PART_GAP.word },
      { kind: 'text', text: 'Coming up,', gap: PART_GAP.sentence },
      { kind: 'next', gap: PART_GAP.comma },
      { kind: 'text', text: `On ${NEON.name}.`, gap: PART_GAP.sentence },
    ]);
    expect(djLinkParts('{next}.', NEON)).toEqual([{ kind: 'next', gap: 0 }]);
    expect(djLinkParts(`${'{dj}'} here.`, NEON)).toEqual([
      { kind: 'text', text: `${NEON.dj.name} here.`, gap: 0 },
    ]);
  });

  it('finds every said line of a mission, wherever the action sits', () => {
    const say = (text: string) => ({ kind: 'say', lines: [{ speaker: 'marla', text }] });
    const def = {
      id: 'test',
      steps: [
        { id: 'a', start: [say('one')], done: [say('two')] },
        { id: 'b', triggers: [{ when: {}, do: [say('three')] }], checkpoint: { start: [say('four')] } },
      ],
    } as unknown as MissionDef;
    expect(missionLines(def).map((l) => l.text)).toEqual(['one', 'two', 'three', 'four']);
    const scenes = {
      id: 'film',
      steps: [
        {
          id: 's',
          kind: 'scene',
          shots: [{ camera: {}, lines: [{ speaker: 'dez', text: 'in a shot' }], do: [say('as it starts')] }],
        },
        { id: 'c', kind: 'choice', options: [{ id: 'a', do: [say('chosen')] }, { id: 'b' }] },
      ],
    } as unknown as MissionDef;
    expect(new Set(missionLines(scenes).map((l) => l.text))).toEqual(
      new Set(['in a shot', 'as it starts', 'chosen']),
    );
  });

  it('covers every mission line and the radio talk once, all spoken by cast voices', () => {
    const script = voiceScript(MISSIONS, RADIO_STATIONS);
    const keys = new Set(script.map((l) => l.key));
    expect(keys.size).toBe(script.length);
    for (const m of MISSIONS)
      for (const line of missionLines(m))
        expect(keys.has(voiceKey(line.speaker, line.text)), line.text).toBe(true);
    for (const s of RADIO_STATIONS) {
      const dj = djSpeaker(s.id);
      for (const title of songTitles(s)) expect(keys.has(voiceKey(dj, title))).toBe(true);
      for (const artist of s.artists) expect(keys.has(voiceKey(dj, byArtist(artist)))).toBe(true);
    }
    for (const line of script) expect(VOICE_CAST[line.speaker], `no voice for ${line.speaker}`).toBeDefined();
    // Every story character has a voice, lines or not.
    for (const c of STORY_CHARACTERS) expect(VOICE_CAST[c.id], c.id).toBeDefined();
  });

  it('the radio reads a link as text clips with the song title and artist between them', () => {
    const script = voiceScript(MISSIONS, RADIO_STATIONS);
    const all: SpeechCatalog = {
      packs: new Map([['p', 'p.ogg']]),
      clips: new Map(script.map((l) => [l.key, { pack: 'p', offset: 0, length: 1, seconds: 1 }])),
    };
    const speech = createRadioSpeech(RADIO_STATIONS, new SpeechLibrary(NO_DECODE, all));
    const dj = djSpeaker(NEON.id);
    const song = { title: songTitles(NEON)[5], artist: NEON.artists[2] };
    const parts = speech.djLink(0, 0, song, null);
    expect(parts?.map((p) => p.key)).toEqual([
      voiceKey(dj, 'That was'),
      voiceKey(dj, 'that one'),
      voiceKey(dj, 'Coming up,'),
      voiceKey(dj, song.title),
      voiceKey(dj, byArtist(song.artist)),
      voiceKey(dj, 'Headlights on, Harbor City.'),
    ]);
    expect(parts?.[4].gap).toBe(PART_GAP.name);
    expect(speech.ident(1)).toHaveLength(1);
    expect(speech.adLine(2, 0, 1)).toHaveLength(1);
    expect(speech.packs(0)).toEqual(['radio-neon', 'radio-neon-names']);
    // Every link of every station resolves with its own song names or none; another
    // station's names are not in its DJ's voice.
    RADIO_STATIONS.forEach((s, i) => {
      const own = { title: songTitles(s)[0], artist: s.artists[0] };
      s.dj.lines.forEach((_, j) => {
        expect(speech.djLink(i, j, own, own)).not.toBeNull();
        expect(speech.djLink(i, j, null, null)).not.toBeNull();
      });
    });
    expect(speech.djLink(1, 0, song, song)).toBeNull();
    // A missing clip: the whole line falls back (no half-spoken links).
    const partial: SpeechCatalog = {
      packs: all.packs,
      clips: new Map([...all.clips].filter(([key]) => key !== voiceKey(dj, NO_NEXT))),
    };
    const fallback = createRadioSpeech(RADIO_STATIONS, new SpeechLibrary(NO_DECODE, partial));
    expect(fallback.djLink(0, 0, null, null)).toBeNull();
    expect(fallback.djLink(0, 0, song, song)).not.toBeNull();
  });
});
