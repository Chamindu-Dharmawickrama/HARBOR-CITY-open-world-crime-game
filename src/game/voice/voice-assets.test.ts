import { describe, expect, it } from 'vitest';
import { voiceKey } from '../../audio/voice/voice-key';
import { MISSIONS } from '../../content/missions/catalog';
import { RADIO_STATIONS } from '../../content/radio';
import { SPEECH_LEXICON } from '../../content/speech-lexicon';
import { VOICE_CAST } from '../../content/voice-cast';
import { lineVoiceSeconds, packFile, VOICE_MANIFEST, voiceCatalog, type VoiceManifest } from './voice-assets';
import { lineFingerprint, voiceScript } from './voice-script';

/** The pack files' bytes (as data URLs: binary files cannot be read raw through Vite). */
const PACK_DATA = import.meta.glob<string>('../../assets/voice/*.ogg', {
  eager: true,
  query: '?inline',
  import: 'default',
});

function bytesOf(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const STALE = 'is stale or missing: run `npm run voices`';

describe('rendered voices', () => {
  it(`every scripted line has an up-to-date clip (else the line ${STALE})`, () => {
    const script = voiceScript(MISSIONS, RADIO_STATIONS);
    const stale: string[] = [];
    for (const line of script) {
      const entry = VOICE_MANIFEST.lines[line.key];
      const fp = lineFingerprint(line, VOICE_CAST, SPEECH_LEXICON);
      if (!entry || entry[4] !== fp || VOICE_MANIFEST.packs[entry[0]] !== line.pack)
        stale.push(`${line.speaker}: ${line.text}`);
    }
    expect(stale, `${stale.length} lines: ${STALE}`).toEqual([]);
    // Nothing shipped that the script no longer says.
    expect(Object.keys(VOICE_MANIFEST.lines).length).toBe(script.length);
  });

  it('each clip is a whole Ogg Opus stream inside its pack, and packs are laid end to end', () => {
    const ends = new Map<string, number>();
    const packs = new Map<string, Uint8Array>();
    for (const name of VOICE_MANIFEST.packs) {
      const data = PACK_DATA[packFile(name)];
      expect(data, `pack ${name}`).toBeDefined();
      if (data) packs.set(name, bytesOf(data));
    }
    expect(Object.keys(PACK_DATA)).toHaveLength(VOICE_MANIFEST.packs.length);
    const entries = Object.values(VOICE_MANIFEST.lines)
      .slice()
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [index, offset, length, seconds] of entries) {
      const name = VOICE_MANIFEST.packs[index];
      const bytes = packs.get(name);
      expect(bytes).toBeDefined();
      if (!bytes) continue;
      expect(offset).toBe(ends.get(name) ?? 0);
      ends.set(name, offset + length);
      const clip = bytes.subarray(offset, offset + length);
      expect(String.fromCharCode(...clip.subarray(0, 4))).toBe('OggS');
      // The first page holds the Opus head; the clip's last page has the end-of-stream flag.
      expect(String.fromCharCode(...clip.subarray(28, 36))).toBe('OpusHead');
      let last = clip.length - 1;
      while (
        last > 0 &&
        !(
          clip[last - 3] === 0x4f &&
          clip[last - 2] === 0x67 &&
          clip[last - 1] === 0x67 &&
          clip[last] === 0x53
        )
      )
        last--;
      expect(clip[last + 2] & 0x04, 'end of stream').toBe(4);
      expect(seconds).toBeGreaterThan(0.3);
      expect(seconds).toBeLessThan(15);
    }
    for (const [name, bytes] of packs) expect(ends.get(name), name).toBe(bytes.length);
    expect(VOICE_MANIFEST.sampleRate).toBe(24000);
  });

  it('the catalog keeps only clips whose pack ships, and times mission lines', () => {
    const catalog = voiceCatalog();
    expect(voiceCatalog()).toBe(catalog);
    expect(catalog.packs.size).toBe(VOICE_MANIFEST.packs.length);
    expect(catalog.clips.size).toBe(Object.keys(VOICE_MANIFEST.lines).length);
    const line = { speaker: 'marla', text: 'unscripted' };
    expect(lineVoiceSeconds(catalog)(line)).toBeUndefined();
    const fake: VoiceManifest = {
      ...VOICE_MANIFEST,
      packs: ['a', 'b'],
      lines: { [voiceKey('x', 'hi')]: [0, 0, 10, 1.5, ''], [voiceKey('x', 'gone')]: [1, 0, 10, 2, ''] },
    };
    const partial = voiceCatalog(fake, { [packFile('a')]: '/a.ogg' });
    expect([...partial.packs]).toEqual([['a', '/a.ogg']]);
    expect(lineVoiceSeconds(partial)({ speaker: 'x', text: 'hi' })).toBe(1.5);
    expect(lineVoiceSeconds(partial)({ speaker: 'x', text: 'gone' })).toBeUndefined();
  });
});
