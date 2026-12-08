import { clamp } from '../core/math';
import type { LineDef } from './mission-def';

export const DIALOGUE = {
  /** On-screen time: base + per character, clamped (s). */
  base: 1.3,
  perChar: 0.055,
  min: 2,
  max: 7,
  /** Gap between two lines (s). */
  gap: 0.25,
} as const;

/** Seconds a subtitle stays up: reading time from its length unless the line sets its own. */
export function lineDuration(line: LineDef): number {
  if (line.seconds !== undefined) return Math.max(0.5, line.seconds);
  return clamp(DIALOGUE.base + DIALOGUE.perChar * line.text.length, DIALOGUE.min, DIALOGUE.max);
}

/**
 * A queue of subtitle lines played one after another on the simulation clock. `current` is the
 * line on screen (null in the gaps and when idle); `onLine` hears each line as it starts.
 */
export class Dialogue {
  private readonly queue: LineDef[] = [];
  private line: LineDef | null = null;
  private timer = 0;
  private gap = 0;
  /** Lines shown so far (tests / probes). */
  shown = 0;
  onLine: ((line: LineDef, seconds: number) => void) | null = null;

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

  get queued(): number {
    return this.queue.length;
  }

  say(lines: readonly LineDef[]): void {
    for (const l of lines) this.queue.push(l);
    if (!this.line && this.gap <= 0) this.next();
  }

  /** Ends the current line early (the next one follows after the usual gap). */
  skip(): void {
    if (!this.line) return;
    this.line = null;
    this.gap = DIALOGUE.gap;
  }

  clear(): void {
    this.queue.length = 0;
    this.line = null;
    this.timer = 0;
    this.gap = 0;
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
    this.timer = lineDuration(line);
    this.shown++;
    this.onLine?.(line, this.timer);
  }
}
