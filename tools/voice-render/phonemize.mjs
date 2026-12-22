/**
 * Text → Kokoro phonemes: Kokoro's own English front end (text normalisation, eSpeak-NG
 * phonemes, the model's phoneme fixes), adapted from kokoro-js 1.2.1 (Apache-2.0,
 * src/phonemize.js) so lexicon entries can be spliced in: respellings replace their match in
 * the text, phoneme entries ("/…/") are inserted as they are.
 */
import { phonemize as espeak } from 'phonemizer';

function splitNum(match) {
  if (match.includes('.')) return match;
  if (match.includes(':')) {
    const [h, m] = match.split(':').map(Number);
    return m === 0 ? `${h} o'clock` : m < 10 ? `${h} oh ${m}` : `${h} ${m}`;
  }
  const year = parseInt(match.slice(0, 4), 10);
  if (year < 1100 || year % 1000 < 10) return match;
  const left = match.slice(0, 2);
  const right = parseInt(match.slice(2, 4), 10);
  const s = match.endsWith('s') ? 's' : '';
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${s}`;
    if (right < 10) return `${left} oh ${right}${s}`;
  }
  return `${left} ${right}${s}`;
}

function flipMoney(match) {
  const unit = match[0] === '$' ? 'dollar' : 'pound';
  if (isNaN(Number(match.slice(1)))) return `${match.slice(1)} ${unit}s`;
  if (!match.includes('.')) return `${match.slice(1)} ${unit}${match.slice(1) === '1' ? '' : 's'}`;
  const [whole, part] = match.slice(1).split('.');
  const n = parseInt(part.padEnd(2, '0'), 10);
  const small = match[0] === '$' ? (n === 1 ? 'cent' : 'cents') : n === 1 ? 'penny' : 'pence';
  return `${whole} ${unit}${whole === '1' ? '' : 's'} and ${n} ${small}`;
}

function pointNum(match) {
  const [a, b] = match.split('.');
  return `${a} point ${b.split('').join(' ')}`;
}

function normalize(text) {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/«/g, '“')
    .replace(/»/g, '”')
    .replace(/[“”]/g, '"')
    .replace(/\(/g, '«')
    .replace(/\)/g, '»')
    .replace(/[^\S \n]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/(?<=\n) +(?=\n)/g, '')
    .replace(/\bD[Rr]\.(?= [A-Z])/g, 'Doctor')
    .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, 'Mister')
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, 'Miss')
    .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, 'Mrs')
    .replace(/\betc\.(?! [A-Z])/gi, 'etc')
    .replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNum)
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, flipMoney)
    .replace(/\d*\.\d+/g, pointNum)
    .replace(/(?<=\d)-(?=\d)/g, ' to ')
    .replace(/(?<=\d)S/g, ' S')
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replace(/(?<=X')S\b/g, 's')
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, '-'))
    .replace(/(?<=[A-Z])\.(?=[A-Z])/gi, '-')
    .trim();
}

const PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCTUATION_RUN = new RegExp(
  `(\\s*[${PUNCTUATION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]+\\s*)+`,
  'g',
);

function splitKeep(text, re) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (at < m.index) out.push({ match: false, text: text.slice(at, m.index) });
    if (m[0].length > 0) out.push({ match: true, text: m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ match: false, text: text.slice(at) });
  return out;
}

/** Kokoro's phonemes for plain text; `lang` 'a' (US) or 'b' (UK). */
async function kokoroPhonemes(text, lang) {
  const sections = splitKeep(normalize(text), PUNCTUATION_RUN);
  const voice = lang === 'a' ? 'en-us' : 'en';
  const raw = (
    await Promise.all(sections.map(async (s) => (s.match ? s.text : (await espeak(s.text, voice)).join(' '))))
  ).join('');
  let p = raw
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ')
    .replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');
  if (lang === 'a') p = p.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
  return p.trim();
}

const isPhonemes = (say) => say.length > 2 && say.startsWith('/') && say.endsWith('/');

/** The text actually spoken: respellings substituted (phoneme entries keep the written word). */
export function spokenText(segments) {
  return segments.map((s) => (s.say !== null && !isPhonemes(s.say) ? s.say : s.text)).join('');
}

/**
 * Phonemes for a line split into lexicon segments (from the game's `lexiconSegments`). Text and
 * respellings run through Kokoro's front end in chunks between phoneme entries.
 */
export async function phonemizeLine(segments, lang) {
  const chunks = [];
  let text = '';
  for (const s of segments) {
    if (s.say !== null && isPhonemes(s.say)) {
      if (text) chunks.push({ text });
      chunks.push({ ipa: s.say.slice(1, -1) });
      text = '';
    } else text += s.say ?? s.text;
  }
  if (text) chunks.push({ text });
  let out = '';
  for (const c of chunks) {
    const p = c.ipa ?? (await kokoroPhonemes(c.text, lang));
    if (!p) continue;
    // A chunk that starts with punctuation attaches to what came before.
    out = out && !/^[;:,.!?—…]/.test(p) ? `${out} ${p}` : out + p;
  }
  return out.trim();
}
