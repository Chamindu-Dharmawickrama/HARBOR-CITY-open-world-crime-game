/**
 * Intelligibility check: Whisper (base.en, transformers.js on the CPU) transcribes each encoded
 * clip and the transcript is compared with the script by letters only (spaces, case, punctuation
 * and number spelling ignored, so "Tide breakers" or "1,000" still match). A high error rate
 * means a word came out wrong; listen to that line and fix it in the lexicon.
 */
import { pipeline } from '@huggingface/transformers';
import { decodeToFloat } from './encode.mjs';

export const ASR_MODEL = 'Xenova/whisper-base.en';

const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10) - 2]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${words(n % 100)}` : ''}`;
  if (n < 1e6) return `${words(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${words(n % 1000)}` : ''}`;
  return String(n);
}

/** Letters only, numbers spelt out ("88.3" → "eightyeightpointthree"). */
export function letters(text) {
  return text
    .toLowerCase()
    .replace(
      /(\d+)\.(\d+)/g,
      (_, a, b) =>
        `${words(Number(a))} point ${b
          .split('')
          .map((d) => ONES[Number(d)])
          .join(' ')}`,
    )
    .replace(/\d[\d,]*/g, (m) => words(Number(m.replace(/,/g, ''))))
    .replace(/&/g, 'and')
    .replace(/[^a-z]/g, '');
}

function levenshtein(a, b) {
  const prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** Letter error rate of a transcript against the closest of the reference texts. */
export function letterErrorRate(transcript, references) {
  const heard = letters(transcript);
  let best = 1;
  for (const ref of references) {
    const want = letters(ref);
    if (want.length === 0) continue;
    best = Math.min(best, levenshtein(heard, want) / want.length);
  }
  return best;
}

export async function createChecker() {
  const asr = await pipeline('automatic-speech-recognition', ASR_MODEL, { dtype: 'fp32', device: 'cpu' });
  return {
    /** Transcript of an encoded clip file. */
    async transcribe(file) {
      const samples = decodeToFloat(file, 16000);
      const out = await asr(samples);
      return String(Array.isArray(out) ? out[0].text : out.text).trim();
    },
  };
}
