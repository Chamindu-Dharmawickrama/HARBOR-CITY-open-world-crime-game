import type { RigidBody } from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { GROUPS_STATIC_WORLD } from './collision-groups';
import { CONTACTS, GROUND, Thing, type Touch } from './contacts';
import { PhysicsWorld } from './physics-world';
import { loadRapier, type Rapier } from './rapier';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
});

interface BoxSpec {
  at: [number, number, number];
  half?: [number, number, number];
  v?: [number, number, number];
  mass?: number;
  id?: number;
  /** Keeps its attitude. */
  steady?: boolean;
}

/** Boxes without gravity that report every touch. */
class Table {
  readonly physics: PhysicsWorld;
  /** A copy of every impact, with its step. */
  readonly impacts: (Pick<Touch, 'x' | 'y' | 'z' | 'nx' | 'ny' | 'nz' | 'speed' | 'slide' | 'impulse'> & {
    a: number;
    b: number;
    dvA: number;
    dvB: number;
    step: number;
  })[] = [];
  readonly scrapes: { step: number; scrape: string; seconds: number }[] = [];
  step = 0;

  constructor(gravity = 0) {
    this.physics = new PhysicsWorld(rapier, gravity);
  }

  box({ at, half = [1, 0.5, 2], v = [0, 0, 0], mass = 1000, id = 0, steady }: BoxSpec): RigidBody {
    const volume = 8 * half[0] * half[1] * half[2];
    const body = this.physics.createDynamicBox({
      halfExtents: half,
      position: at,
      linearVelocity: v,
      density: mass / volume,
      friction: 0.3,
      restitution: 0,
      ccd: true,
    });
    body.lockRotations(steady ?? false, true);
    const collider = body.collider(0);
    collider.setActiveEvents(rapier.ActiveEvents.CONTACT_FORCE_EVENTS);
    collider.setContactForceEventThreshold(mass * 0.5);
    this.physics.contacts.register(new Thing('vehicle', id, 'metal', mass), collider);
    return body;
  }

  run(seconds: number, each?: () => void): void {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      this.physics.step();
      this.step++;
      for (const t of this.physics.contacts.touches) {
        const { x, y, z, nx, ny, nz, speed, slide, impulse, scrape } = t;
        if (t.impact)
          this.impacts.push({
            ...{ x, y, z, nx, ny, nz, speed, slide, impulse, step: this.step },
            ...{ a: t.a.thing.id, b: t.b.thing.id, dvA: t.a.dv, dvB: t.b.dv },
          });
        if (scrape === 'starts' || scrape === 'ended')
          this.scrapes.push({ step: this.step, scrape, seconds: t.scrapeSeconds });
      }
      each?.();
    }
  }
}

describe('contacts', () => {
  it('one box running into another is one impact: speed, direction, place and change of speed', () => {
    const table = new Table();
    const fast = table.box({ at: [0, 0, 0], v: [0, 0, 12], id: 1 });
    const still = table.box({ at: [0, 0, 6], mass: 3000, id: 2 });
    table.run(1);
    expect(table.impacts).toHaveLength(1);
    const [hit] = table.impacts;
    const mine = hit.a === 1 ? 1 : -1;
    expect(hit.speed).toBeCloseTo(12, 1);
    expect(hit.slide).toBeLessThan(0.1);
    // The normal points from a to b.
    expect(hit.nz * mine).toBeCloseTo(1, 2);
    // The faces meet 2 m behind the middle of the second box.
    expect(hit.z).toBeCloseTo(4, 0);
    // Without bounce both go on at 12 × 1000 / 4000 = 3 m/s.
    expect(hit.impulse / 9000).toBeCloseTo(1, 1);
    expect(mine === 1 ? hit.dvA : hit.dvB).toBeCloseTo(9, 0);
    expect(mine === 1 ? hit.dvB : hit.dvA).toBeCloseTo(3, 0);
    expect(fast.linvel().z).toBeCloseTo(3, 0);
    expect(still.linvel().z).toBeCloseTo(3, 0);
  });

  it('counts the speed of both, and of a turning body at the point that hits', () => {
    const headOn = new Table();
    headOn.box({ at: [0, 0, 0], v: [0, 0, 8] });
    headOn.box({ at: [0, 0, 8], v: [0, 0, -8] });
    headOn.run(1);
    expect(headOn.impacts.map((i) => Math.round(i.speed))).toEqual([16]);

    // A door-like swing: the body stands still, its end does not.
    const swing = new Table();
    const door = swing.box({ at: [0, 0, 0], half: [0.2, 0.5, 2] });
    door.setAngvel({ x: 0, y: 4, z: 0 }, true);
    swing.physics.createFixedBox({ halfExtents: [0.5, 1, 0.5], position: [1.4, 0, 1.6] });
    swing.run(0.6);
    expect(swing.impacts.length).toBeGreaterThan(0);
    expect(swing.impacts[0].speed).toBeGreaterThan(5);
  });

  it('something asleep has no speed', () => {
    const table = new Table();
    const still = table.box({ at: [0, 0, 6], id: 2 });
    still.sleep();
    table.box({ at: [0, 0, 0], v: [0, 0, 10], id: 1 });
    table.run(1);
    expect(table.impacts).toHaveLength(1);
    expect(table.impacts[0].speed).toBeCloseTo(10, 1);
  });

  it('pushing is no crash, and a second blow counts when it is harder than what is left of the first', () => {
    const table = new Table();
    const pusher = table.box({ at: [0, 0, 0], v: [0, 0, 10], steady: true });
    const other = table.box({ at: [0, 0, 5], steady: true });
    table.run(0.5);
    expect(table.impacts).toHaveLength(1);
    // Pressed on for a second.
    table.run(1, () => pusher.applyImpulse({ x: 0, y: 0, z: 40 }, true));
    expect(table.impacts).toHaveLength(1);
    // A gentle bump right after a hard one belongs to it, the same bump later does not.
    other.setTranslation({ x: 0, y: 0, z: 100 }, true);
    other.setLinvel({ x: 0, y: 0, z: 0 }, true);
    pusher.setTranslation({ x: 0, y: 0, z: 95.9 }, true);
    pusher.setLinvel({ x: 0, y: 0, z: 6 }, true);
    table.run(0.2);
    expect(table.impacts).toHaveLength(2);
    pusher.setLinvel({ x: 0, y: 0, z: other.linvel().z + 1.5 }, true);
    table.run(0.2);
    expect(table.impacts).toHaveLength(2);
    table.run(2 * CONTACTS.forget);
    pusher.setLinvel({ x: 0, y: 0, z: other.linvel().z + 1.5 }, true);
    table.run(0.5);
    expect(table.impacts).toHaveLength(3);
  });

  it('sliding along a wall is a scrape from the first contact to the last', () => {
    const table = new Table();
    const box = table.box({ at: [0, 0, 0], v: [3, 0, 12], steady: true });
    table.physics.createFixedBox({ halfExtents: [0.5, 2, 40], position: [2, 0, 30] });
    let touching = 0;
    table.run(2, () => {
      if (box.translation().z < 12) box.applyImpulse({ x: 20, y: 0, z: 0 }, true);
      else if (box.linvel().x > -1) box.applyImpulse({ x: -300, y: 0, z: 0 }, true);
      if (table.physics.contacts.touches.some((t) => t.now)) touching++;
    });
    expect(table.impacts).toHaveLength(1);
    expect(table.impacts[0].speed).toBeCloseTo(3, 0);
    expect(table.impacts[0].slide).toBeCloseTo(12, 0);
    expect(table.scrapes.map((s) => s.scrape)).toEqual(['starts', 'ended']);
    expect(table.scrapes[1].seconds).toBeCloseTo(touching / 60, 1);
  });

  it('meets a triangle mesh like anything else, whose points come without impulses', () => {
    const table = new Table(-9.81);
    const { world } = table.physics;
    const vertices = new Float32Array([-20, 0, -20, 20, 0, -20, 20, 0, 20, -20, 0, 20]);
    const mesh = world.createCollider(
      rapier.ColliderDesc.trimesh(vertices, new Uint32Array([0, 2, 1, 0, 3, 2])).setCollisionGroups(
        GROUPS_STATIC_WORLD,
      ),
    );
    table.physics.contacts.register(GROUND, mesh);
    const box = table.box({ at: [0.4, 5.5, 0.3] });
    let corners = 0;
    table.run(2, () => {
      const [touch] = table.physics.contacts.touches;
      if (!touch?.impact) return;
      expect([touch.a.thing, touch.b.thing]).toContain(GROUND);
      const mine = touch.a.thing === GROUND ? touch.b : touch.a;
      corners = touch.points;
      // On the body: its underside, away from the middle.
      for (let i = 0; i < corners; i++) {
        expect(mine.at[i * 3 + 1]).toBeCloseTo(-0.5, 1);
        expect(Math.abs(mine.at[i * 3])).toBeLessThan(1.05);
        expect(Math.abs(mine.at[i * 3 + 2])).toBeLessThan(2.05);
      }
    });
    expect(box.translation().y).toBeCloseTo(0.5, 1);
    expect(corners).toBeGreaterThanOrEqual(4);
    expect(table.impacts).toHaveLength(1);
    // √(2 g h) from 5 m.
    expect(table.impacts[0].speed).toBeCloseTo(9.9, 0);
    expect(Math.abs(table.impacts[0].ny)).toBeCloseTo(1, 2);
    expect(table.impacts[0].y).toBeCloseTo(0, 1);
  });

  it('remembers who set a thing in motion', () => {
    const table = new Table();
    const { contacts } = table.physics;
    const cars = [0, 6, 12].map((z, i) =>
      table.box({ at: [0, 0, z], v: [0, 0, i === 0 ? 12 : 0], id: i + 1 }),
    );
    const things = cars.map((c) => contacts.thingOf(c.collider(0).handle) as Thing);
    expect(contacts.causeOf(things[2])).toBe(things[2]);
    table.run(1.5);
    expect(table.impacts).toHaveLength(2);
    expect(things.map((t) => contacts.causeOf(t))).toEqual([things[0], things[0], things[0]]);
    table.run(CONTACTS.causeLasts + 0.5);
    expect(contacts.causeOf(things[2])).toBe(things[2]);
  });

  it('forgets what is gone', () => {
    const table = new Table();
    const a = table.box({ at: [0, 0, 0], v: [0, 0, 10], id: 1 });
    const b = table.box({ at: [0, 0, 5], id: 2 });
    table.run(0.3);
    const { handle } = b.collider(0);
    table.physics.removeBody(b);
    expect(table.physics.contacts.thingOf(handle)).toBeNull();
    a.setLinvel({ x: 0, y: 0, z: 1 }, true);
    table.run(CONTACTS.forget + 0.1);
    expect(table.physics.contacts.touches).toHaveLength(0);
  });

  it('takes a blow that somebody else worked out for a crash like any other', () => {
    const table = new Table();
    const car = table.box({ at: [0, 0, 0], v: [0, 0, 10], id: 1 });
    // Too far away to be touched by itself.
    const other = table.box({ at: [0, 0, 30], id: 2 });
    const { contacts } = table.physics;
    contacts.strike(car, other, { x: 0.5, y: 0.2, z: 2, nx: 0, nz: 1 }, 10, 6000);
    table.run(0.5);
    expect(table.impacts).toHaveLength(1);
    const [hit] = table.impacts;
    expect(hit).toMatchObject({ x: 0.5, y: 0.2, z: 2, speed: 10 });
    const mine = hit.a === 1;
    expect(mine ? hit.nz : -hit.nz).toBe(1);
    expect(mine ? hit.dvA : hit.dvB).toBeCloseTo(0.1, 5);
    const [striker, struck] = [car, other].map((o) => contacts.thingOf(o.collider(0).handle) as Thing);
    expect(contacts.causeOf(struck)).toBe(striker);
  });
});
