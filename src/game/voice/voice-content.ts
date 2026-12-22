import { MISSIONS } from '../../content/missions/catalog';
import { RADIO_STATIONS } from '../../content/radio';
import { SPEECH_LEXICON } from '../../content/speech-lexicon';
import { VOICE_CAST } from '../../content/voice-cast';
import { lexiconSegments } from './lexicon';
import { lineFingerprint, voiceScript, type VoiceLine } from './voice-script';

/**
 * The voice script of the game's content, with the cast and lexicon it is rendered with. This is
 * the module `npm run voices` loads (through Vite, in Node) to know what to render.
 */
export function fullVoiceScript(): VoiceLine[] {
  return voiceScript(MISSIONS, RADIO_STATIONS);
}

export { lexiconSegments, lineFingerprint, SPEECH_LEXICON, VOICE_CAST };
