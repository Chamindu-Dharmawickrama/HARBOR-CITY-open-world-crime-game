export const DRAW_PACING = {
  /** After a drawn frame, leave the CPU to the simulation for this many times what the frame took. */
  idleRatio: 6,
  /** …but show a new picture at least this often (ms, counted from the end of the last frame). */
  maxIdleMs: 4000,
  /** A frame not reported finished after this long counts as finished (lost context, no fences). */
  maxDrawMs: 10_000,
} as const;

/** WebGL drivers that draw on the CPU (Chrome's SwiftShader, Mesa's llvmpipe, Windows' WARP). */
export function isSoftwareRenderer(gpuName: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpuName);
}

/**
 * Decides which frames are drawn when drawing runs on the CPU: there a frame takes hundreds of
 * milliseconds of every core, and since the loop runs at most a few fixed steps per frame, drawing
 * each one slows the simulation to a fraction of real time. A drawn frame is followed by a pause in
 * proportion to its cost; the frames in between run everything except the draw itself.
 */
export class DrawPacer {
  private submittedAt = 0;
  private drawing = false;
  private nextAt = 0;
  private wanted = false;
  private held = false;

  /** A drawn frame is still being worked on by the renderer. */
  get busy(): boolean {
    return this.drawing;
  }

  /** Draws nothing (but requested frames) until released: what is watched must not wait for a frame. */
  hold(on: boolean): void {
    this.held = on;
  }

  /** Skips the pause: the next frame is drawn as soon as the renderer is free. */
  request(): void {
    this.wanted = true;
  }

  /** The frame drawn last was finished (`nowMs`), as reported by the renderer's fence. */
  finished(nowMs: number): void {
    if (!this.drawing) return;
    this.drawing = false;
    const cost = nowMs - this.submittedAt;
    this.nextAt = nowMs + Math.min(cost * DRAW_PACING.idleRatio, DRAW_PACING.maxIdleMs);
  }

  shouldDraw(nowMs: number): boolean {
    if (this.drawing && nowMs - this.submittedAt >= DRAW_PACING.maxDrawMs) this.finished(nowMs);
    if (this.drawing) return false;
    return this.wanted || (!this.held && nowMs >= this.nextAt);
  }

  /** A frame starts drawing. */
  started(nowMs: number): void {
    this.drawing = true;
    this.wanted = false;
    this.submittedAt = nowMs;
  }
}
