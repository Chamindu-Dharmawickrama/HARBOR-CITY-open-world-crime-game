import { fnv1a32 } from '../../core/hash';

/**
 * Identity of a rendered speech clip: its speaker and the exact text (8 hex digits). Rewording a
 * line gives it a new key, so a clip can never play for text it was not rendered from.
 */
export function voiceKey(speaker: string, text: string): string {
  return fnv1a32(`${speaker}\n${text}`).toString(16).padStart(8, '0');
}
