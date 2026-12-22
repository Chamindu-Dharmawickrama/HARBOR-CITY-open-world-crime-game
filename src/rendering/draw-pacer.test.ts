import { describe, expect, it } from 'vitest';
import { DRAW_PACING, DrawPacer, isSoftwareRenderer } from './draw-pacer';

describe('isSoftwareRenderer', () => {
  it('knows the CPU rasterisers and leaves real GPUs alone', () => {
    for (const name of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      'Mesa llvmpipe (LLVM 17.0.6, 256 bits)',
      'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)',
    ])
      expect(isSoftwareRenderer(name), name).toBe(true);
    for (const name of [
      'ANGLE (AMD, AMD Radeon 780M Graphics (0x00001900) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)',
      'unknown',
    ])
      expect(isSoftwareRenderer(name), name).toBe(false);
  });
});

describe('DrawPacer', () => {
  it('draws the first frame, then nothing until that frame is finished', () => {
    const pacer = new DrawPacer();
    expect(pacer.shouldDraw(0)).toBe(true);
    pacer.started(0);
    expect(pacer.busy).toBe(true);
    expect(pacer.shouldDraw(50)).toBe(false);
    expect(pacer.shouldDraw(5000)).toBe(false);
  });

  it('pauses in proportion to what the frame cost, up to a limit', () => {
    const pacer = new DrawPacer();
    pacer.started(1000);
    pacer.finished(1100);
    expect(pacer.busy).toBe(false);
    expect(pacer.shouldDraw(1100 + 100 * DRAW_PACING.idleRatio - 1)).toBe(false);
    expect(pacer.shouldDraw(1100 + 100 * DRAW_PACING.idleRatio)).toBe(true);
    pacer.started(2000);
    pacer.finished(4000);
    expect(pacer.shouldDraw(4000 + DRAW_PACING.maxIdleMs - 1)).toBe(false);
    expect(pacer.shouldDraw(4000 + DRAW_PACING.maxIdleMs)).toBe(true);
  });

  it('a request skips the pause but not a frame still being drawn', () => {
    const pacer = new DrawPacer();
    pacer.started(0);
    pacer.request();
    expect(pacer.shouldDraw(100)).toBe(false);
    pacer.finished(300);
    expect(pacer.shouldDraw(301)).toBe(true);
    // One request, one frame.
    pacer.started(301);
    pacer.finished(400);
    expect(pacer.shouldDraw(401)).toBe(false);
  });

  it('draws only requested frames while it is held', () => {
    const pacer = new DrawPacer();
    pacer.hold(true);
    expect(pacer.shouldDraw(60_000)).toBe(false);
    pacer.request();
    expect(pacer.shouldDraw(60_001)).toBe(true);
    pacer.started(60_001);
    pacer.finished(60_101);
    expect(pacer.shouldDraw(120_000)).toBe(false);
    pacer.hold(false);
    expect(pacer.shouldDraw(120_000)).toBe(true);
  });

  it('gives up on a frame that never reports finished', () => {
    const pacer = new DrawPacer();
    pacer.started(0);
    expect(pacer.shouldDraw(DRAW_PACING.maxDrawMs - 1)).toBe(false);
    pacer.request();
    expect(pacer.shouldDraw(DRAW_PACING.maxDrawMs)).toBe(true);
  });
});
