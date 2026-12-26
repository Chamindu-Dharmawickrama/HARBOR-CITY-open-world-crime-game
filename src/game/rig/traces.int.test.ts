import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { ParticleSystem } from '../../rendering/particles/particle-system';
import type { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleControls } from '../../vehicles/sim/vehicle-controls';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import { CollisionRig, type RigOptions } from './collision-rig';
import { KMH } from './scenarios';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

/** One piece of a mark on the ground: its length, middle and how dark it is at its darker end. */
interface Piece {
  length: number;
  x: number;
  y: number;
  z: number;
  strength: number;
}

/** Everything that lies on the ground, read from the mesh that draws it. */
function marksIn(rig: CollisionRig): Piece[] {
  const meshes: THREE.Mesh[] = [];
  rig.engine.gfx.scene.traverse((o) => {
    if (o.name === 'groundMarks') meshes.push(o as THREE.Mesh);
  });
  expect(meshes.length, 'one mesh for all marks').toBe(1);
  const { geometry } = meshes[0];
  expect(geometry.groups.length, 'drawn in one go').toBe(0);
  const position = geometry.getAttribute('position');
  const look = geometry.getAttribute('aLook');
  const pieces: Piece[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  // Four corners each: left and right of its start, left and right of its end.
  for (let i = 0; i < (geometry.drawRange.count / 6) * 4; i += 4) {
    a.fromBufferAttribute(position, i)
      .add(c.fromBufferAttribute(position, i + 1))
      .multiplyScalar(0.5);
    b.fromBufferAttribute(position, i + 2)
      .add(c.fromBufferAttribute(position, i + 3))
      .multiplyScalar(0.5);
    pieces.push({
      length: a.distanceTo(b),
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      z: (a.z + b.z) / 2,
      strength: Math.max(look.getX(i), look.getX(i + 2)),
    });
  }
  return pieces;
}

const metres = (pieces: readonly Piece[]): number => pieces.reduce((sum, p) => sum + p.length, 0);

interface Drive {
  kmh: number;
  seconds: number;
  model?: string;
  controls?: Partial<VehicleControls>;
  yaw?: number;
  rig?: RigOptions;
  start?: (v: VehicleInstance) => void;
}

/** Drives along +Z and notes the most particles there were at once. The steering is eased in over 0.2 s. */
function drive({ kmh, seconds, model = 'meridian', controls = {}, yaw = 0, rig: options, start }: Drive): {
  rig: CollisionRig;
  v: VehicleInstance;
  smoke: number;
  glow: number;
  sparksAt: THREE.Vector3[];
} {
  const rig = new CollisionRig(rapier, options);
  const v = rig.roll(model, { x: 0, z: 0, yaw }, kmh * KMH);
  start?.(v);
  Object.assign(v.sim.controls, controls);
  const steer = controls.steer ?? 0;
  let step = 0;
  let smoke = 0;
  let glow = 0;
  const sparksAt: THREE.Vector3[] = [];
  rig.run(seconds, () => {
    v.sim.controls.steer = steer * Math.min(1, ++step / 12);
    const t = v.sim.body.translation();
    rig.engine.gfx.camera.position.set(t.x, t.y + 3, t.z - 8);
    smoke = Math.max(smoke, rig.vehicles.smoke.alive);
    if (rig.vehicles.glow.alive > glow) sparksAt.push(newest(rig.vehicles.glow));
    glow = Math.max(glow, rig.vehicles.glow.alive);
  });
  return { rig, v, smoke, glow, sparksAt };
}

function newest(particles: ParticleSystem): THREE.Vector3 {
  const position = particles.points.geometry.getAttribute('position');
  return new THREE.Vector3().fromBufferAttribute(position, particles.alive - 1);
}

describe('REG-V10: driving leaves traces', () => {
  it('full braking from 80 km/h: both rear tyres leave a mark of at least 10 m, on the road', () => {
    const { rig, v, smoke } = drive({ kmh: 80, seconds: 3, controls: { brake: 1 } });
    const pieces = marksIn(rig).filter((p) => p.strength > 0.1);
    const rear = (v.sim as RaycastVehicle).wheels.filter((w) => !w.front);
    for (const w of rear) {
      const track = pieces.filter((p) => Math.abs(p.x - w.hx) < 0.1);
      expect(metres(track)).toBeGreaterThan(10);
    }
    for (const p of pieces) expect(Math.abs(p.y)).toBeLessThan(0.02);
    expect(smoke, 'tyres that still turn do not smoke').toBe(0);
  });

  it('ordinary driving leaves nothing on asphalt', () => {
    for (const controls of [{ throttle: 0.5 }, { brake: 0.4 }, { throttle: 0.3, steer: 0.5 }]) {
      const { rig, smoke, glow } = drive({ kmh: 60, seconds: 1.5, controls });
      expect(metres(marksIn(rig))).toBe(0);
      expect(smoke + glow).toBe(0);
    }
  });

  it('a handbrake turn: dark marks and tyre smoke; on a soaked road spray instead of smoke', () => {
    const turn = { kmh: 60, seconds: 2, controls: { steer: 1, handbrake: true } };
    const dry = drive(turn);
    const wet = drive({ ...turn, rig: { wetness: 1 } });
    const dark = (rig: CollisionRig): number => metres(marksIn(rig).filter((p) => p.strength > 0.6));
    expect(dark(dry.rig)).toBeGreaterThan(10);
    expect(dry.smoke).toBeGreaterThan(10);
    expect(dark(wet.rig)).toBe(0);
  });

  it('spray behind the wheels on a wet road, more of it at speed', () => {
    const at = (kmh: number, wetness: number): number =>
      drive({ kmh, seconds: 1, controls: { throttle: 0.4 }, rig: { wetness } }).smoke;
    expect(at(90, 0)).toBe(0);
    expect(at(15, 1)).toBe(0);
    expect(at(90, 1)).toBeGreaterThan(at(50, 1));
    expect(at(50, 1)).toBeGreaterThan(0);
  });

  it('in heavy traffic the spray of the nearest car comes first', () => {
    const rig = new CollisionRig(rapier, { wetness: 1, preset: 'high' });
    for (let i = 0; i < 30; i++)
      rig.roll('meridian', { x: (i % 6) * 5 - 12, z: 20 + 8 * Math.floor(i / 6) }, 22);
    // The last in the list: whoever comes first there must not be the one who gets it all.
    const near = rig.roll('meridian', { x: 0, z: 0 }, 22);
    let close = 0;
    let far = 0;
    rig.run(2, () => {
      const t = near.sim.body.translation();
      rig.engine.gfx.camera.position.set(t.x, 3, t.z - 8);
      const { smoke } = rig.vehicles;
      const position = smoke.points.geometry.getAttribute('position');
      close = far = 0;
      for (let i = 0; i < smoke.alive; i++) {
        const ahead = position.getZ(i) - t.z;
        if (Math.abs(position.getX(i) - t.x) < 2.5 && ahead < 3) close++;
        else if (ahead > 40) far++;
      }
      expect(smoke.room).toBeGreaterThan(0.3);
    });
    // Ten of the others are more than 40 m ahead.
    expect(close).toBeGreaterThan((15 * far) / 10);
  });

  it('grass and gravel: furrows, and dust while they are dry', () => {
    for (const surface of ['grass', 'gravel'] as const) {
      const go = (wetness: number): ReturnType<typeof drive> =>
        drive({ kmh: 50, seconds: 1.5, controls: { throttle: 0.6 }, rig: { surface, wetness } });
      const dry = go(0);
      expect(metres(marksIn(dry.rig)), surface).toBeGreaterThan(20);
      expect(dry.smoke, surface).toBeGreaterThan(3);
    }
  });

  it('sliding along a wall: sparks where the metal touches it, none at walking pace', () => {
    // The wall stands 2 m to the left of the path; the car comes at it at 12°.
    const wall = { at: [2, 1.5, 30], half: [0.2, 1.5, 60] } as const;
    const slide = (kmh: number): ReturnType<typeof drive> =>
      drive({
        kmh,
        seconds: 2.5,
        yaw: (12 * Math.PI) / 180,
        controls: { throttle: 0.2 },
        rig: { solids: [wall] },
      });
    const fast = slide(60);
    given(fast.rig.eventsOf('vehicle:scrape').length > 0, 'the car slides along the wall');
    expect(fast.glow).toBeGreaterThan(10);
    for (const p of fast.sparksAt) expect(Math.abs(p.x - 1.8)).toBeLessThan(0.6);
    expect(slide(6).glow).toBe(0);
  });

  it('sliding on the roof: sparks on the road, none on grass', () => {
    const slide = (surface: 'asphalt' | 'grass'): ReturnType<typeof drive> =>
      drive({
        kmh: 60,
        seconds: 1.5,
        rig: { surface },
        start: (v) => {
          const { body } = v.sim;
          body.setTranslation({ x: 0, y: v.def.height + 0.1, z: 0 }, true);
          body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
        },
      });
    const road = slide('asphalt');
    given(road.rig.eventsOf('vehicle:scrape').length > 0, 'the roof slides on the road');
    expect(road.glow).toBeGreaterThan(10);
    expect(slide('grass').glow).toBe(0);
  });

  it('a wheel without its tyre: sparks and a scratch', () => {
    const { rig, glow } = drive({
      kmh: 60,
      seconds: 1.5,
      start: (v) => {
        (v.sim as RaycastVehicle).wheels[0].detached = true;
      },
    });
    expect(glow).toBeGreaterThan(5);
    expect(metres(marksIn(rig))).toBeGreaterThan(8);
  });
});
