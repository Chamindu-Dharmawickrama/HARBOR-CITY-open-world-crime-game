import { clamp } from '../core/math';
import type { LineDef } from './mission-def';

export const DIALOGUE = {
  /** On-screen time: base + per character, clamped (s). */
  base: 1.3,
  perChar: 0.055,
  min: 2,
  max: 7,
  /** A voiced line stays up this long after its clip ends (s). */
  voiceTail: 0.35,
  /** Gap between two lines (s). */
  gap: 0.25,
} as const;

/** Length of a line's rendered voice (s), or undefined when it has none. */
export type VoiceSeconds = (line: LineDef) => number | undefined;

/**
 * Seconds a subtitle stays up: the line's own setting, else long enough to read it and to hear
 * all of its voice (a voice is never cut to fit the reading time).
 */
export function lineDuration(line: LineDef, voiceSeconds?: VoiceSeconds): number {
  if (line.seconds !== undefined) return Math.max(0.5, line.seconds);
  const reading = clamp(DIALOGUE.base + DIALOGUE.perChar * line.text.length, DIALOGUE.min, DIALOGUE.max);
  const voice = voiceSeconds?.(line);
  return voice === undefined ? reading : Math.max(reading, voice + DIALOGUE.voiceTail);
}

/**
 * A queue of subtitle lines played one after another on the simulation clock. `current` is the
 * line on screen (null in the gaps and when idle); `onLine` hears each line as it starts and
 * `onStop` a line that is cut short.
 */
export class Dialogue {
  private readonly queue: LineDef[] = [];
  private line: LineDef | null = null;
  private timer = 0;
  private gap = 0;
  /** Lines shown so far (tests / probes). */
  shown = 0;
  onLine: ((line: LineDef, seconds: number) => void) | null = null;
  onStop: ((line: LineDef) => void) | null = null;

  constructor(private readonly voiceSeconds?: VoiceSeconds) {}

  /** The line on screen, or null. */
  get current(): LineDef | null {
    return this.line;
  }

  /** Seconds left of the current line. */
  get remaining(): number {
    return this.line ? this.timer : 0;
  }

  /** Nothing playing and nothing queued. */
  get idle(): boolean {
    return this.line === null && this.queue.length === 0;
  }

  /** Seconds until everything queued has been said (gaps included). */
  get left(): number {
    let t = this.line ? this.timer : 0;
    for (const l of this.queue) t += DIALOGUE.gap + lineDuration(l, this.voiceSeconds);
    return t;
  }

  get queued(): number {
    return this.queue.length;
  }

  say(lines: readonly LineDef[]): void {
    for (const l of lines) this.queue.push(l);
    if (!this.line && this.gap <= 0) this.next();
  }

  /** Ends the current line early (the next one follows after the usual gap). */
  skip(): void {
    const line = this.line;
    if (!line) return;
    this.line = null;
    this.gap = DIALOGUE.gap;
    this.onStop?.(line);
  }

  clear(): void {
    const line = this.line;
    this.queue.length = 0;
    this.line = null;
    this.timer = 0;
    this.gap = 0;
    if (line) this.onStop?.(line);
  }

  step(dt: number): void {
    if (this.line) {
      this.timer -= dt;
      if (this.timer > 0) return;
      this.line = null;
      this.gap = DIALOGUE.gap;
    }
    if (this.gap > 0) {
      this.gap -= dt;
      if (this.gap > 0) return;
      this.gap = 0;
    }
    if (this.queue.length > 0) this.next();
  }

  private next(): void {
    const line = this.queue.shift();
    if (!line) return;
    this.line = line;
    this.timer = lineDuration(line, this.voiceSeconds);
    this.shown++;
    this.onLine?.(line, this.timer);
  }
}
