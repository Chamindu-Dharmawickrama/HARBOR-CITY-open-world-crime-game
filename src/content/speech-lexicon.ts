/**
 * How to say words the speech front end (eSpeak-NG phonemes, as Kokoro reads them) gets wrong:
 * invented names, call signs, frequencies. `npm run voices` applies these before it renders a
 * line; the subtitles keep the written text. Changing an entry marks every line containing the
 * match stale until it is rendered again.
 *
 * `say` is either a plain respelling ("Tay-oh") or phonemes between slashes ("/kɹˈoʊl/", the
 * Kokoro vocabulary: IPA with ˈ ˌ stress marks). Respellings are easier to keep; use phonemes
 * when a respelling still comes out wrong. Check a word with `npm run voices -- --say="…"`.
 */
export interface LexiconEntry {
  /** As written in the script (whole words, matched case-insensitively). */
  readonly match: string;
  readonly say: string;
}

export const SPEECH_LEXICON: readonly LexiconEntry[] = [
  // A thoughtful hum, not the letters M M.
  { match: 'Mm', say: 'Hmm' },
  // Names: the dictionary guess was "TEE-oh", "HAL-oh-ran", "la-ZAR-ray", "po-LAR-is".
  { match: 'Teo', say: 'Tay-oh' },
  { match: 'Halloran', say: '/hˈæləɹən/' },
  { match: 'Lazare', say: 'la-zar' },
  { match: 'Polaris', say: '/pəlˈæɹɪs/' },
  // Station frequencies as presenters say them ("one hundred two point seven" otherwise).
  { match: '102.7', say: 'one oh two point seven' },
];
