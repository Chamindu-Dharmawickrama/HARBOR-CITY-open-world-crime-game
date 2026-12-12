import { fnv1a32, hashCombine } from '../../core/hash';
import { Rng } from '../../core/rng';

/**
 * Babble voices: speech-like gibberish from a formant synth. Text → syllables with vowel
 * formants, consonant onsets, timing and an intonation contour, per speaker voice. Pure: the
 * same speaker and text always produce the same sequence (the player schedules it).
 */

/** A speaker's voice. */
export interface VoiceProfile {
  /** Mean fundamental (Hz). */
  readonly pitch: number;
  /** Formant scale (vocal tract length): 1 adult male, ~1.15 adult female, < 1 large/deep. */
  readonly formant: number;
  /** Syllables per second. */
  readonly rate: number;
  /** Breathiness 0..1 (noise mixed into the voiced source). */
  readonly breath: number;
  /** Intonation range in semitones. */
  readonly range: number;
  /** Seed of the speaker's small random variations. */
  readonly seed: number;
}

export type OnsetKind = 'none' | 'fricative' | 'plosive' | 'sonorant';

export interface Syllable {
  /** Seconds from the start of the line. */
  readonly start: number;
  /** Consonant onset before the vowel (s). */
  readonly onset: number;
  readonly onsetKind: OnsetKind;
  /** Centre of the onset noise (Hz). */
  readonly noiseHz: number;
  /** Vowel duration (s). */
  readonly vowel: number;
  /** Pitch at the vowel start and end (Hz). */
  readonly f0Start: number;
  readonly f0End: number;
  /** Formants of the vowel (Hz). */
  readonly f1: number;
  readonly f2: number;
  readonly f3: number;
  /** Loudness 0..1. */
  readonly amp: number;
}

export interface BabbleLine {
  readonly syllables: readonly Syllable[];
  /** Seconds until the last syllable ends. */
  readonly duration: number;
}

/** Adult-male vowel formants (Hz); scaled by `formant`. */
const VOWELS: Readonly<Record<string, readonly [number, number, number]>> = {
  a: [730, 1090, 2440],
  e: [530, 1840, 2480],
  i: [300, 2250, 3000],
  o: [570, 840, 2410],
  u: [320, 900, 2250],
  y: [300, 2100, 2900],
  // Two-letter groups read as diphthong-ish nuclei: start vowel.
  ə: [500, 1500, 2500],
};

const FRICATIVES: Readonly<Record<string, number>> = {
  s: 5800,
  z: 5000,
  f: 4200,
  v: 3600,
  h: 2200,
  x: 4800,
  c: 5200,
  j: 3200,
};
const PLOSIVES: Readonly<Record<string, number>> = {
  p: 1800,
  b: 1400,
  t: 3800,
  d: 3200,
  k: 2600,
  g: 2200,
  q: 2400,
};
const SONORANTS = new Set(['m', 'n', 'l', 'r', 'w', 'y']);

export const BABBLE = {
  /** Pause after a comma / sentence end (s). */
  comma: 0.16,
  stop: 0.28,
  /** Gap between words (s). */
  word: 0.035,
  /** Longest syllable run per word (long words are compressed). */
  maxPerWord: 4,
  /** Lines never speed up by more than this before syllables are dropped. */
  maxSpeedup: 1.5,
} as const;

/** The voice of a speaker: deterministic from its id, overridden where content says so. */
export function voiceProfile(id: string, overrides: Partial<VoiceProfile> = {}): VoiceProfile {
  const seed = fnv1a32(`voice:${id}`);
  const rng = new Rng(seed);
  const high = rng.chance(0.45);
  const base: VoiceProfile = {
    pitch: high ? rng.range(165, 235) : rng.range(88, 140),
    formant: high ? rng.range(1.08, 1.2) : rng.range(0.9, 1.04),
    rate: rng.range(4.4, 6),
    breath: rng.range(0.05, 0.3),
    range: rng.range(3, 6.5),
    seed,
  };
  return { ...base, ...overrides };
}

interface RawSyllable {
  onset: string;
  vowel: string;
  coda: string;
  stressed: boolean;
  pause: number;
  question: boolean;
  exclaim: boolean;
  sentenceStart: boolean;
}

function splitSyllables(text: string): RawSyllable[] {
  const out: RawSyllable[] = [];
  let sentenceStart = true;
  for (const token of text.split(/\s+/)) {
    if (token.length === 0) continue;
    const letters = token.toLowerCase().replace(/[^a-z]/g, '');
    const trailing = /[.!?]+["')\]]*$/.test(token) ? 'stop' : /[,;:—–-]["')\]]*$/.test(token) ? 'comma' : '';
    const question = /\?/.test(token);
    const exclaim = /!/.test(token);
    const word: RawSyllable[] = [];
    let i = 0;
    let onset = '';
    while (i < letters.length) {
      const c = letters[i];
      if ('aeiouy'.includes(c) && !(c === 'y' && i === 0 && letters.length > 1)) {
        let vowel = c;
        while (i + 1 < letters.length && 'aeiou'.includes(letters[i + 1])) vowel += letters[++i];
        word.push({
          onset,
          vowel,
          coda: '',
          stressed: false,
          pause: 0,
          question: false,
          exclaim: false,
          sentenceStart: false,
        });
        onset = '';
      } else onset += c;
      i++;
    }
    if (word.length === 0 && letters.length > 0)
      word.push({
        onset: '',
        vowel: 'ə',
        coda: letters,
        stressed: false,
        pause: 0,
        question: false,
        exclaim: false,
        sentenceStart: false,
      });
    else if (onset.length > 0 && word.length > 0) word[word.length - 1].coda = onset;
    if (word.length === 0) continue;
    // Long words keep their first and last syllables.
    while (word.length > BABBLE.maxPerWord) word.splice(word.length - 2, 1);
    word[0].stressed = true;
    word[0].sentenceStart = sentenceStart;
    const last = word[word.length - 1];
    last.pause = trailing === 'stop' ? BABBLE.stop : trailing === 'comma' ? BABBLE.comma : BABBLE.word;
    last.question = question;
    last.exclaim = exclaim;
    sentenceStart = trailing === 'stop';
    out.push(...word);
  }
  return out;
}

function onsetOf(onset: string): { kind: OnsetKind; hz: number } {
  const c = onset[0];
  if (c === undefined) return { kind: 'none', hz: 0 };
  if (onset.startsWith('sh') || onset.startsWith('ch')) return { kind: 'fricative', hz: 3000 };
  const fricative = FRICATIVES[c];
  if (fricative !== undefined) return { kind: 'fricative', hz: fricative };
  const plosive = PLOSIVES[c];
  if (plosive !== undefined) return { kind: 'plosive', hz: plosive };
  if (SONORANTS.has(c)) return { kind: 'sonorant', hz: 0 };
  return { kind: 'plosive', hz: 2500 };
}

/**
 * Syllables for one subtitle line in `voice`. `maxSeconds` (the subtitle's time on screen) caps
 * the length: the line speeds up a little, then drops syllables.
 */
export function babbleLine(text: string, voice: VoiceProfile, maxSeconds = Infinity): BabbleLine {
  const raw = splitSyllables(text);
  const rng = new Rng(hashCombine(voice.seed, fnv1a32(text)));
  const base = 1 / voice.rate;
  // Natural length first, then a uniform speed-up to fit.
  let natural = 0;
  for (const s of raw) natural += base * (s.stressed ? 1.2 : 0.9) * (1 + 0.15 * s.coda.length) + s.pause;
  const budget = maxSeconds * 0.94;
  const speed = natural > budget ? Math.min(BABBLE.maxSpeedup, natural / budget) : 1;
  // Pitch: declination across each sentence, stress bumps, question rise, exclamation lift.
  const syllables: Syllable[] = [];
  let t = 0;
  let sentencePos = 0;
  let sentenceLength = 1;
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    if (s.sentenceStart || i === 0) {
      sentencePos = 0;
      sentenceLength = 1;
      for (let j = i + 1; j < raw.length && !raw[j].sentenceStart; j++) sentenceLength++;
    }
    const length = (base * (s.stressed ? 1.2 : 0.9) * (1 + 0.15 * s.coda.length)) / speed;
    const onset = onsetOf(s.onset);
    const onsetTime =
      onset.kind === 'none' ? 0 : Math.min(length * 0.4, onset.kind === 'plosive' ? 0.035 : 0.06);
    const vowelTime = Math.max(0.04, length - onsetTime);
    if (t + onsetTime + vowelTime > maxSeconds) break;
    const progress = sentenceLength > 1 ? sentencePos / (sentenceLength - 1) : 0;
    let semis = voice.range * (0.45 - 0.9 * progress) + rng.range(-0.6, 0.6);
    if (s.stressed) semis += voice.range * 0.3;
    const exclaim = s.exclaim || raw.slice(i).find((r) => r.pause >= BABBLE.stop)?.exclaim === true;
    if (exclaim) semis += 2;
    const f0Start = voice.pitch * Math.pow(2, semis / 12);
    let endSemis = semis - 0.6;
    if (s.question) endSemis = semis + 5;
    const f0End = voice.pitch * Math.pow(2, endSemis / 12);
    const formants = VOWELS[s.vowel[0]] ?? VOWELS['ə'];
    const k = voice.formant;
    syllables.push({
      start: t,
      onset: onsetTime,
      onsetKind: onset.kind,
      noiseHz: onset.hz,
      vowel: vowelTime,
      f0Start,
      f0End,
      f1: formants[0] * k,
      f2: formants[1] * k,
      f3: formants[2] * k,
      amp: (s.stressed ? 0.95 : 0.75) * (exclaim ? 1.1 : 1) * rng.range(0.9, 1),
    });
    t += onsetTime + vowelTime + s.pause / speed;
    sentencePos++;
  }
  const last = syllables[syllables.length - 1];
  return { syllables, duration: last ? last.start + last.onset + last.vowel : 0 };
}
