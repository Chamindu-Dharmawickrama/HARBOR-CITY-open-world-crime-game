/**
 * Kokoro-82M speech synthesis in Node (onnxruntime on the CPU). The model is driven directly
 * with phonemes and a style vector, so lines can use lexicon phonemes and voices can be blends
 * of two stock voices. Stock voice files ship with kokoro-js; the model downloads once into
 * the transformers.js cache under this tool's node_modules.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Tensor } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';

export const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const SAMPLE_RATE = 24000;
const STYLE = 256;
const STYLES_PER_VOICE = 510;
const VOICES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'node_modules',
  'kokoro-js',
  'voices',
);

/** 'a' (US English) or 'b' (UK English) from a voice id. */
export function languageOf(voice) {
  const lang = voice[0];
  if (lang !== 'a' && lang !== 'b') throw new Error(`Voice ${voice} is not English (af_/am_/bf_/bm_).`);
  return lang;
}

function loadVoice(id) {
  const bytes = readFileSync(path.join(VOICES_DIR, `${id}.bin`));
  const data = new Float32Array(new Uint8Array(bytes).buffer);
  if (data.length !== STYLE * STYLES_PER_VOICE)
    throw new Error(`Voice ${id}: unexpected size ${data.length}`);
  return data;
}

export async function createRenderer({ dtype = 'fp32', onProgress = null } = {}) {
  const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
    dtype,
    device: 'cpu',
    progress_callback: onProgress,
  });
  const voices = new Map();
  const voice = (id) => {
    let v = voices.get(id);
    if (!v) voices.set(id, (v = loadVoice(id)));
    return v;
  };
  const styles = new Map();
  /** A cast entry's style table: the voice, or a blend of two. */
  const styleOf = (cast) => {
    const key = JSON.stringify(cast);
    let s = styles.get(key);
    if (s) return s;
    const a = voice(cast.voice);
    if (!cast.blend) s = a;
    else {
      const b = voice(cast.blend.voice);
      const share = cast.blend.share;
      s = new Float32Array(a.length);
      for (let i = 0; i < a.length; i++) s[i] = a[i] * (1 - share) + b[i] * share;
    }
    styles.set(key, s);
    return s;
  };
  const vocab = new Set(
    Object.keys(
      tts.tokenizer.model.tokens_to_ids ? Object.fromEntries(tts.tokenizer.model.tokens_to_ids) : {},
    ),
  );
  return {
    /** Phoneme characters the model does not know (they would be dropped silently). */
    unknownPhonemes(phonemes) {
      if (vocab.size === 0) return [];
      return [...new Set([...phonemes].filter((c) => c !== ' ' && !vocab.has(c)))];
    },
    /** Speech for a phoneme string in a cast entry's voice: mono float samples at 24 kHz. */
    async synth(phonemes, cast) {
      const { input_ids } = tts.tokenizer(phonemes, { truncation: true });
      const tokens = input_ids.dims.at(-1);
      const table = styleOf(cast);
      const at = STYLE * Math.min(Math.max(tokens - 2, 0), STYLES_PER_VOICE - 1);
      const { waveform } = await tts.model({
        input_ids,
        style: new Tensor('float32', table.slice(at, at + STYLE), [1, STYLE]),
        speed: new Tensor('float32', [cast.speed], [1]),
      });
      return new Float32Array(waveform.data);
    },
  };
}
