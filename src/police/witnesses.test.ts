import { describe, expect, it } from 'vitest';
import { crimeById } from '../content/crimes';
import { Rng } from '../core/rng';
import type { CrimeId } from './crime-def';
import {
  WITNESS,
  Witnesses,
  type CrimeEvent,
  type Observer,
  type WitnessKind,
  type WitnessWorld,
} from './witnesses';

interface FakeObserver extends Observer {
  able: boolean;
}

/** A flat world with observers and optional walls (segments in XZ that block sight). */
class FakeWorld implements WitnessWorld {
  readonly list: FakeObserver[] = [];
  readonly walls: { ax: number; az: number; bx: number; bz: number }[] = [];
  daylight = 1;

  add(id: number, kind: WitnessKind, x: number, z: number, yaw: number, fov = 1.75): FakeObserver {
    const o: FakeObserver = { id, kind, x, y: 1.6, z, yaw, fov, able: true };
    this.list.push(o);
    return o;
  }

  observers(x: number, z: number, radius: number, out: Observer[]): number {
    let n = 0;
    for (const o of this.list) {
      if ((o.x - x) ** 2 + (o.z - z) ** 2 > radius * radius || n >= out.length) continue;
      Object.assign(out[n++], { id: o.id, kind: o.kind, x: o.x, y: o.y, z: o.z, yaw: o.yaw, fov: o.fov });
    }
    return n;
  }

  lineOfSight(ax: number, _ay: number, az: number, bx: number, _by: number, bz: number): boolean {
    for (const w of this.walls) if (segmentsCross(ax, az, bx, bz, w.ax, w.az, w.bx, w.bz)) return false;
    return true;
  }

  light(): number {
    return this.daylight;
  }

  able(id: number): boolean {
    return this.list.find((o) => o.id === id)?.able ?? false;
  }
}

function segmentsCross(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const d1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  const d3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

let serial = 0;
function crime(id: CrimeId, x = 0, z = 0): CrimeEvent {
  return { serial: ++serial, crime: crimeById(id), x, y: 1.3, z, crouched: false, speed: 1.5, victim: -1 };
}

/** Facing from (x, z) toward the origin. */
function toward(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

function settle(w: Witnesses, seconds: number): { reports: string[]; stopped: number } {
  const reports: string[] = [];
  let stopped = 0;
  for (let t = 0; t < seconds; t += 1 / 60)
    w.step(
      1 / 60,
      (e, by) => reports.push(`${e.crime.id}:${by}`),
      () => stopped++,
    );
  return { reports, stopped };
}

describe('witnesses', () => {
  const rng = new Rng(7);

  it('no witnesses, no report', () => {
    const world = new FakeWorld();
    const w = new Witnesses(world);
    const r = w.check(crime('murder'), rng);
    expect(r).toEqual({ police: false, calls: 0, cameras: 0 });
    expect(settle(w, 20).reports).toEqual([]);
    expect(w.totals.unseen).toBe(1);
  });

  it('a civilian who sees it calls it in after a delay', () => {
    const world = new FakeWorld();
    world.add(1, 'civilian', 0, 12, toward(0, 12));
    const w = new Witnesses(world);
    expect(w.check(crime('assault'), rng).calls).toBe(1);
    expect(settle(w, WITNESS.callBase - 0.2).reports).toEqual([]);
    expect(settle(w, 10).reports).toEqual(['assault:civilian']);
  });

  it('quiet crimes need the witness to face it; loud ones make people look', () => {
    const world = new FakeWorld();
    // Standing 10 m away, looking straight away from the crime.
    world.add(1, 'civilian', 0, 10, toward(0, 10) + Math.PI);
    const w = new Witnesses(world);
    expect(w.check(crime('carTheft'), rng).calls).toBe(0);
    expect(w.check(crime('shotsFired'), rng).calls).toBe(1);
  });

  it('walls and distance hide crimes; night shortens the range', () => {
    const world = new FakeWorld();
    world.add(1, 'civilian', 0, 15, toward(0, 15));
    world.walls.push({ ax: -5, az: 7, bx: 5, bz: 7 });
    const w = new Witnesses(world);
    expect(w.check(crime('assault'), rng).calls).toBe(0);
    world.walls.length = 0;
    world.list[0].z = 70;
    expect(w.check(crime('assault'), rng).calls).toBe(0);
    world.list[0].z = 34;
    world.list[0].yaw = toward(0, 34);
    expect(w.check(crime('assault'), rng).calls).toBe(1);
    w.clear();
    world.daylight = 0;
    expect(w.check(crime('assault'), rng).calls).toBe(0);
  });

  it('officers see it at once and their sighting cancels the calls about it', () => {
    const world = new FakeWorld();
    world.add(1, 'civilian', 0, 10, toward(0, 10));
    world.add(2, 'police', 8, 0, toward(8, 0));
    const w = new Witnesses(world);
    const r = w.check(crime('shooting'), rng);
    expect(r.police).toBe(true);
    expect(w.pending.length).toBe(0);
  });

  it('a witness stopped before the call goes through reports nothing', () => {
    const world = new FakeWorld();
    const a = world.add(1, 'civilian', 0, 10, toward(0, 10));
    const w = new Witnesses(world);
    w.check(crime('assault'), rng);
    expect(w.calls).toBe(1);
    settle(w, 1);
    a.able = false;
    const out = settle(w, 15);
    expect(out.reports).toEqual([]);
    expect(out.stopped).toBe(1);
  });

  it('two witnesses of one crime give one report; the victim is never a witness', () => {
    const world = new FakeWorld();
    world.add(1, 'civilian', 0, 10, toward(0, 10));
    world.add(2, 'civilian', 6, 6, toward(6, 6));
    const w = new Witnesses(world);
    const e = crime('assault');
    e.victim = 2;
    expect(w.check(e, rng).calls).toBe(1);
    expect(settle(w, 15).reports).toEqual(['assault:civilian']);
    expect(w.check(crime('assault'), rng).calls).toBe(2);
    expect(settle(w, 15).reports).toEqual(['assault:civilian']);
  });

  it('cameras see only inside their cone and report quickly', () => {
    const world = new FakeWorld();
    const cam = world.add(-1, 'camera', 0, 14, toward(0, 14), 0.75);
    const w = new Witnesses(world);
    expect(w.check(crime('carTheft'), rng).cameras).toBe(1);
    expect(settle(w, WITNESS.cameraDelay + 0.1).reports).toEqual(['carTheft:camera']);
    cam.yaw += 1.2;
    expect(w.check(crime('shotsFired'), rng).cameras).toBe(0);
  });
});
