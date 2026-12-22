import manifestJson from '../../assets/voice/manifest.json';
import type { SpeechCatalog, SpeechClip } from '../../audio/voice/speech-library';
import { voiceKey } from '../../audio/voice/voice-key';
import type { LineDef } from '../../missions/mission-def';

/** `src/assets/voice/manifest.json`, written by `npm run voices`. */
export interface VoiceManifest {
  readonly version: number;
  readonly model: string;
  readonly render: number;
  readonly sampleRate: number;
  readonly loudness: number;
  readonly packs: readonly string[];
  /** key → [pack index, byte offset, byte length, seconds, fingerprint]. */
  readonly lines: Readonly<Record<string, readonly [number, number, number, number, string]>>;
}

/** Built pack URLs (Vite fingerprints the files), by path relative to this module. */
const PACK_FILES = import.meta.glob<string>('../../assets/voice/*.ogg', {
  eager: true,
  query: '?url',
  import: 'default',
});

export const VOICE_MANIFEST = manifestJson as unknown as VoiceManifest;

export const packFile = (pack: string): string => `../../assets/voice/${pack}.ogg`;

let shipped: SpeechCatalog | null = null;

/** The clip catalog for the audio engine: packs that exist, clips whose pack exists. */
export function voiceCatalog(
  manifest: VoiceManifest = VOICE_MANIFEST,
  files: Readonly<Record<string, string>> = PACK_FILES,
): SpeechCatalog {
  const isShipped = manifest === VOICE_MANIFEST && files === PACK_FILES;
  if (isShipped && shipped) return shipped;
  const packs = new Map<string, string>();
  for (const name of manifest.packs) {
    const url = files[packFile(name)];
    if (url !== undefined) packs.set(name, url);
  }
  const clips = new Map<string, SpeechClip>();
  for (const [key, [index, offset, length, seconds]] of Object.entries(manifest.lines)) {
    const pack = manifest.packs[index];
    if (pack !== undefined && packs.has(pack)) clips.set(key, { pack, offset, length, seconds });
  }
  const catalog = { packs, clips };
  if (isShipped) shipped = catalog;
  return catalog;
}

/** Length of a speaker's rendered line (s), or undefined when it has no clip. */
export function clipSeconds(catalog: SpeechCatalog, speaker: string, text: string): number | undefined {
  return catalog.clips.get(voiceKey(speaker, text))?.seconds;
}

/** For the mission runner: how long a line's voice runs. */
export function lineVoiceSeconds(catalog: SpeechCatalog): (line: LineDef) => number | undefined {
  return (line) => clipSeconds(catalog, line.speaker, line.text);
}
