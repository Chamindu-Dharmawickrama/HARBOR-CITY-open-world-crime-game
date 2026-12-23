import { describe, expect, it } from 'vitest';
import type { CameraDef } from './mission-def';
import { cameraPose, cameraSubjects, frameShot, SHOT, type CameraPose, type ShotPoint } from './shot-camera';

/** Two people 2 m apart on the z axis, facing each other: `a` looks south (+Z) at `b`. */
const PEOPLE: Record<string, ShotPoint> = {
  a: { x: 10, y: 1, z: 0, yaw: 0, face: 1.6 },
  b: { x: 10, y: 1, z: 2, yaw: Math.PI, face: 1.7 },
  spot: { x: 0, y: 0, z: 0, yaw: Math.PI / 2, face: 0 },
};
const point = (id: string): ShotPoint | null => PEOPLE[id] ?? null;

function shoot(c: CameraDef, t = 0, flip = false): CameraPose {
  const out = cameraPose();
  expect(frameShot(c, point, flip, t, out)).toBe(true);
  return out;
}

const distance = (p: CameraPose): number => Math.hypot(p.lx - p.ex, p.ly - p.ey, p.lz - p.ez);

describe('frameShot', () => {
  it('a close-up looks at the face from the side of the person they talk to', () => {
    const p = shoot({ kind: 'close', who: 'a', from: 'b' });
    expect(p.lx).toBeCloseTo(10);
    expect(p.ly).toBeCloseTo(1 + 1.6 - SHOT.headroom);
    // In front of the face (b stands at +z), turned a little off the line.
    expect(p.ez).toBeGreaterThan(1);
    expect(Math.hypot(p.ex - 10, p.ez)).toBeCloseTo(SHOT.closeDistance);
    expect(p.ey).toBeCloseTo(2.6);
    expect(p.fov).toBe(SHOT.fov.close);
  });

  it('an over-the-shoulder shot stands behind the listener and shows the speaker', () => {
    const p = shoot({ kind: 'over', who: 'a', from: 'b' });
    expect(p.lz).toBe(0);
    expect(p.ez).toBeCloseTo(2 + SHOT.overBack);
    expect(Math.abs(p.ex - 10)).toBeCloseTo(SHOT.overSide);
    expect(p.ey).toBeGreaterThan(1 + 1.7);
  });

  it('a two-shot looks at the middle of the pair from the side', () => {
    const p = shoot({ kind: 'two', who: 'a', and: 'b', distance: 4 });
    expect(p.lz).toBeCloseTo(1);
    expect(p.ez).toBeCloseTo(1);
    expect(Math.abs(p.ex - 10)).toBeCloseTo(4);
  });

  it('`side` and a flip each move the camera across the line; both together put it back', () => {
    for (const c of [
      { kind: 'close', who: 'a', from: 'b' },
      { kind: 'over', who: 'a', from: 'b' },
      { kind: 'two', who: 'a', and: 'b' },
    ] as const) {
      const right = shoot(c).ex - 10;
      expect(Math.abs(right)).toBeGreaterThan(0.1);
      expect(shoot({ ...c, side: -1 }).ex - 10).toBeCloseTo(-right);
      expect(shoot(c, 0, true).ex - 10).toBeCloseTo(-right);
      expect(shoot({ ...c, side: -1 }, 0, true).ex - 10).toBeCloseTo(right);
    }
  });

  it('a free frame is given in the frame of its place: right, up, forward', () => {
    // The spot faces east (+X): forward is +X, right is south (+Z).
    const p = shoot({ kind: 'frame', at: 'spot', eye: [2, 1.5, 3], look: [0, 1, 10], fov: 50 });
    expect([p.ex, p.ey, p.ez].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([3, 1.5, 2]);
    expect(p.lx).toBeCloseTo(10);
    expect(p.lz).toBeCloseTo(0);
    expect(p.fov).toBe(50);
  });

  it('a push moves in over the shot, never through the subject', () => {
    const c = { kind: 'close', who: 'a', from: 'b', distance: 2 } as const;
    const still = distance(shoot(c));
    expect(distance(shoot({ ...c, push: 0.5 }, 0))).toBeCloseTo(still);
    expect(distance(shoot({ ...c, push: 0.5 }, 1))).toBeCloseTo(still - 0.5);
    expect(distance(shoot({ ...c, push: 9 }, 1))).toBeCloseTo(SHOT.minDistance);
    expect(distance(shoot({ ...c, push: -1 }, 1))).toBeCloseTo(still + 1);
  });

  it('says so when someone is not there', () => {
    const out = cameraPose();
    expect(frameShot({ kind: 'over', who: 'a', from: 'nobody' }, point, false, 0, out)).toBe(false);
    expect(
      frameShot({ kind: 'frame', at: 'nowhere', eye: [0, 0, 0], look: [0, 0, 1] }, point, false, 0, out),
    ).toBe(false);
    expect(cameraSubjects({ kind: 'two', who: 'a', and: 'b' })).toEqual(['a', 'b']);
    expect(cameraSubjects({ kind: 'frame', at: 'spot', eye: [0, 0, 0], look: [0, 0, 1] })).toEqual(['spot']);
  });
});
