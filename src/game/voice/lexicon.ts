import type { LexiconEntry } from '../../content/speech-lexicon';
import { fnv1a32 } from '../../core/hash';

/** A run of a line's text: as written (`say` null) or a lexicon match with how to say it. */
export interface SpokenSegment {
  readonly text: string;
  readonly say: string | null;
}

const patterns = new WeakMap<LexiconEntry, RegExp>();

/** Whole-word, case-insensitive matcher for an entry (letters/digits may not touch its ends). */
function patternOf(entry: LexiconEntry): RegExp {
  let re = patterns.get(entry);
  if (!re) {
    const escaped = entry.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
    patterns.set(entry, re);
  }
  return re;
}

/**
 * Splits `text` at lexicon matches, left to right; where two entries match at the same place the
 * longer one wins.
 */
export function lexiconSegments(text: string, lexicon: readonly LexiconEntry[]): SpokenSegment[] {
  const out: SpokenSegment[] = [];
  let at = 0;
  while (at < text.length) {
    let best: { index: number; length: number; entry: LexiconEntry } | null = null;
    for (const entry of lexicon) {
      const re = patternOf(entry);
      re.lastIndex = at;
      const m = re.exec(text);
      if (!m) continue;
      if (!best || m.index < best.index || (m.index === best.index && m[0].length > best.length))
        best = { index: m.index, length: m[0].length, entry };
    }
    if (!best) break;
    if (best.index > at) out.push({ text: text.slice(at, best.index), say: null });
    out.push({ text: text.slice(best.index, best.index + best.length), say: best.entry.say });
    at = best.index + best.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), say: null });
  return out;
}

/** The lexicon entries a line uses, hashed (a change to any of them makes the line stale). */
export function lexiconFingerprint(text: string, lexicon: readonly LexiconEntry[]): string {
  const used = lexiconSegments(text, lexicon)
    .filter((s) => s.say !== null)
    .map((s) => `${s.text.toLowerCase()}=${s.say ?? ''}`);
  return used.length === 0 ? '0' : fnv1a32(used.join('|')).toString(16).padStart(8, '0');
}
