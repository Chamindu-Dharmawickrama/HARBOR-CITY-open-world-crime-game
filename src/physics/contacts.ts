import type {
  Collider,
  EventQueue,
  RigidBody,
  Rotation,
  TempContactForceEvent,
  TempContactManifold,
  Vector,
  World as RapierWorld,
} from '@dimforge/rapier3d-compat';

export const CONTACTS = {
  /** Things that meet at less than this speed press or slide, they do not crash (m/s). */
  minSpeed: 0.5,
  /** After a blow the next one of the same two must be harder than what is left of it: 1/e after this time (s). */
  calm: 0.5,
  /** Two things that have not touched for this long are strangers again (s). */
  forget: 1,
  /** Sliding past each other faster than this scrapes (m/s), once it has lasted `scrapeAfter` seconds. */
  scrapeSpeed: 1,
  scrapeAfter: 0.05,
  /** A scrape goes on through gaps up to this long (s): sliding bodies hop. */
  scrapeGap: 0.2,
  /** Whoever set a thing in motion is remembered for this long (s). */
  causeLasts: 4,
  /** A point this far apart from the other body does not touch it (m). */
  touching: 0.03,
  /** Points closer than this are one (m). */
  samePoint: 0.05,
  /** Things that stay in touch are looked at again this often (steps): reading the points is the costly part. */
  reread: 6,
} as const;

/** Most points kept of one touch. */
const MAX_POINTS = 8;

export type ThingKind = 'ground' | 'structure' | 'prop' | 'vehicle' | 'person' | 'debris';
/** What a thing sounds and breaks like. */
export type Material = 'stone' | 'earth' | 'metal' | 'wood' | 'plastic' | 'rubber' | 'flesh';

/** One object of the game, however many bodies and colliders it is made of. */
export class Thing {
  constructor(
    readonly kind: ThingKind,
    /** Vehicle id, entity of a person, number of a prop; −1 when nobody asks. */
    readonly id: number,
    readonly material: Material,
    /** kg; Infinity for what stands fast. */
    public mass: number,
  ) {}
  /** Who set it in motion, until that step (`Contacts.causeOf`). */
  mover: Thing | null = null;
  moverUntil = 0;
}

/** The ground, in however many pieces it is loaded. */
export const GROUND = new Thing('ground', -1, 'stone', Infinity);

/** A body and the speed it had when the step began. */
interface Mover {
  readonly body: RigidBody;
  /** Moved by forces. Kinematic bodies keep their speed through a contact. */
  dynamic: boolean;
  awake: boolean;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

/** What a collider is part of. */
interface Role {
  readonly thing: Thing;
  readonly part: string;
  readonly mover: Mover | null;
  /** Pose of the collider on its body (in the world, without a body). */
  readonly at: Vector;
  readonly turn: Rotation;
}

/** One of the two things of a touch, and what it feels. */
export class Side {
  thing!: Thing;
  /** The part that is touched ('body', 'cabin' of a vehicle). */
  part = 'body';
  /** Its own speed toward the other one when they met (m/s, negative: away from it). */
  toward = 0;
  /** Change of its speed by the push of this step (m/s); 0 for what stands fast. */
  dv = 0;
  /** Where it is touched, in the axes of its body (x, y, z per point; `Touch.points` of them), and their middle. */
  readonly at = new Float32Array(MAX_POINTS * 3);
  readonly middle: Vector = { x: 0, y: 0, z: 0 };
  /** The body the middle belongs to. */
  mover: Mover | null = null;
}

/**
 * Two things that touch, or did a moment ago. The normal points from `a` to `b`: `b` is pushed along it,
 * `a` against it.
 */
export class Touch {
  readonly a = new Side();
  readonly b = new Side();
  /** They touch in this step. The values below are from the last step in which they did. */
  now = false;
  /** Middle of the touching area (m). */
  x = 0;
  y = 0;
  z = 0;
  nx = 0;
  ny = 0;
  nz = 0;
  /** Speed at which they came together, and at which they slide past each other (m/s). */
  speed = 0;
  slide = 0;
  /** What pushed them apart in this step (N·s, along the normal). */
  impulse = 0;
  /** Points kept in `Side.at`. */
  points = 0;
  /** A crash begins in this step. One crash is one impact, however long they stay together. */
  impact = false;
  scrape: 'no' | 'starts' | 'lasts' | 'ended' = 'no';
  /** Length of the scrape so far (s). */
  scrapeSeconds = 0;

  // The resolver's own notes: steps of the last touch and of the last reading, whether this step reads.
  touched = -1;
  readAt = -1;
  reading = true;
  strongest = 0;
  fx = 0;
  fy = 0;
  fz = 0;
  hardest = 0;
  hitAt = 0;
  slidFrom = -1;
  slidTo = -1;
}

/** A blow the solver knows nothing of (`Contacts.strike`). */
interface Blow {
  a: Role;
  b: Role;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  speed: number;
  force: number;
}

const NO_TURN: Rotation = { x: 0, y: 0, z: 0, w: 1 };
const force: Vector = { x: 0, y: 0, z: 0 };
const point: Vector = { x: 0, y: 0, z: 0 };
const position: Vector = { x: 0, y: 0, z: 0 };
const rotation: Rotation = { x: 0, y: 0, z: 0, w: 1 };
const centre: Vector = { x: 0, y: 0, z: 0 };
const va: Vector = { x: 0, y: 0, z: 0 };
const vb: Vector = { x: 0, y: 0, z: 0 };
const linear: Vector = { x: 0, y: 0, z: 0 };
const angular: Vector = { x: 0, y: 0, z: 0 };

/** Where the two colliders of an event touch, in their own axes: the points, and their sum by weight. */
class Meeting {
  readonly of1 = new Float32Array(MAX_POINTS * 3);
  readonly of2 = new Float32Array(MAX_POINTS * 3);
  readonly sum1: Vector = { x: 0, y: 0, z: 0 };
  readonly sum2: Vector = { x: 0, y: 0, z: 0 };
  count = 0;
  weight = 0;
  /** Distance of the nearest point, which counts even if it is not quite there. */
  nearest = Infinity;

  clear(): void {
    this.count = this.weight = 0;
    this.sum1.x = this.sum1.y = this.sum1.z = 0;
    this.sum2.x = this.sum2.y = this.sum2.z = 0;
  }
}

function rotate(v: Vector, q: Rotation): void {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  v.x += q.w * tx + q.y * tz - q.z * ty;
  v.y += q.w * ty + q.z * tx - q.x * tz;
  v.z += q.w * tz + q.x * ty - q.y * tx;
}

function place(v: Vector, at: Vector, turn: Rotation): void {
  rotate(v, turn);
  v.x += at.x;
  v.y += at.y;
  v.z += at.z;
}

/**
 * Turns the contacts of a physics step into what happened to things: which two met, where, from which
 * side and how fast, once per crash, and how long they scraped along each other afterwards.
 *
 * Everything that is created with a collider can say what it is (`register`). After `PhysicsWorld.step`
 * the systems of the `postPhysics` phase read `touches`; nobody is called back.
 *
 * Speeds are those before the step: afterwards the solver has already stopped the bodies. Rapier reports
 * the force between two colliders but no friction, so the speed of sliding comes from the bodies.
 */
export class Contacts {
  /** Things that touch now or did within the last second. */
  readonly touches: readonly Touch[];
  private readonly open: Touch[] = [];
  private readonly spare: Touch[] = [];
  private readonly roles = new Map<number, Role>();
  private readonly movers: Mover[] = [];
  private readonly blows: Blow[] = [];
  private readonly meeting = new Meeting();
  private step = 0;

  constructor(
    private readonly world: RapierWorld,
    private readonly dt: number,
  ) {
    this.touches = this.open;
  }

  /**
   * Says what a collider is part of. Colliders nobody has registered count as part of a building
   * (without a body) or as debris.
   */
  register(thing: Thing, collider: Collider, part = 'body'): void {
    const body = collider.parent();
    this.roles.set(collider.handle, {
      thing,
      part,
      mover: body && this.moverOf(body),
      at: (body && collider.translationWrtParent()) ?? { ...collider.translation() },
      turn: (body ? collider.rotationWrtParent() : { ...collider.rotation() }) ?? NO_TURN,
    });
  }

  /** What a collider is part of, if it has been registered. */
  thingOf(handle: number): Thing | null {
    return this.roles.get(handle)?.thing ?? null;
  }

  /** Before a collider goes. */
  forget(collider: Collider): void {
    this.roles.delete(collider.handle);
  }

  /** Before a body goes, with all its colliders. */
  forgetBody(body: RigidBody): void {
    for (let i = 0; i < body.numColliders(); i++) this.roles.delete(body.collider(i).handle);
    const i = this.movers.findIndex((m) => m.body === body);
    if (i >= 0) this.movers.splice(i, 1);
  }

  /** Who set a thing in motion: the first car of a pile-up, the car that sent a bin flying; else the thing itself. */
  causeOf(thing: Thing): Thing {
    return thing.mover && this.step <= thing.moverUntil ? thing.mover : thing;
  }

  /**
   * `a` hits `b` in the coming step, but the solver keeps the two apart (a vehicle and somebody on foot): the
   * caller has moved them itself. For everybody else it is a touch like any other.
   */
  strike(
    a: RigidBody,
    b: RigidBody,
    at: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly nx: number;
      readonly nz: number;
    },
    speed: number,
    force: number,
  ): void {
    const { x, y, z, nx, nz } = at;
    this.blows.push({
      a: this.roleOf(a.collider(0)),
      b: this.roleOf(b.collider(0)),
      x,
      y,
      z,
      nx,
      nz,
      speed,
      force,
    });
  }

  /** Right before the step: how fast is everything? */
  beforeStep(): void {
    for (const m of this.movers) {
      m.awake = !m.body.isSleeping();
      if (!m.awake) continue;
      m.dynamic = m.body.isDynamic();
      if (m.dynamic) readSpeed(m);
    }
  }

  /** Right after the step. */
  afterStep(events: EventQueue): void {
    this.step++;
    for (const t of this.open) {
      t.now = false;
      t.impact = false;
    }
    events.drainContactForceEvents(this.onForce);
    for (const blow of this.blows) this.take(blow);
    this.blows.length = 0;
    for (let i = this.open.length - 1; i >= 0; i--) {
      const t = this.open[i];
      if (t.now) this.weigh(t);
      this.followSlide(t);
      if (this.step - t.touched > CONTACTS.forget / this.dt) {
        this.open.splice(i, 1);
        this.spare.push(t);
      }
    }
  }

  /** Notes a blow as a touch of this step. */
  private take(blow: Blow): void {
    const { a, b, speed, force: strength } = blow;
    const t = this.touchOf(a.thing, b.thing);
    const sign = t.a.thing === a.thing ? 1 : -1;
    t.now = true;
    t.touched = t.readAt = this.step;
    t.x = blow.x;
    t.y = blow.y;
    t.z = blow.z;
    t.nx = blow.nx * sign;
    t.ny = 0;
    t.nz = blow.nz * sign;
    t.fx = t.nx * strength;
    t.fy = 0;
    t.fz = t.nz * strength;
    t.speed = speed;
    t.slide = 0;
    t.points = 1;
    for (const role of [a, b]) {
      const side = role.thing === t.a.thing ? t.a : t.b;
      side.part = role.part;
      side.mover = role.mover;
      side.toward = role === a ? speed : 0;
      const { middle } = side;
      middle.x = blow.x;
      middle.y = blow.y;
      middle.z = blow.z;
      if (role.mover) {
        role.mover.body.translation(position);
        role.mover.body.rotation(rotation);
        middle.x -= position.x;
        middle.y -= position.y;
        middle.z -= position.z;
        rotation.w = -rotation.w;
        rotate(middle, rotation);
      }
      store(middle, side.at, 0);
    }
  }

  private readonly onForce = (event: TempContactForceEvent): void => {
    const c1 = this.world.getCollider(event.collider1());
    const c2 = this.world.getCollider(event.collider2());
    if (!c1 || !c2) return;
    const r1 = this.roleOf(c1);
    const r2 = this.roleOf(c2);
    if (r1.thing === r2.thing) return;
    // The force on the second collider.
    event.totalForce(force);
    const strength = Math.hypot(force.x, force.y, force.z);
    if (strength === 0) return;

    const t = this.touchOf(r1.thing, r2.thing);
    const swapped = t.a.thing !== r1.thing;
    const ra = swapped ? r2 : r1;
    const rb = swapped ? r1 : r2;
    const sign = swapped ? -1 : 1;
    if (!t.now) {
      t.reading = t.touched !== this.step - 1 || this.step - t.readAt >= CONTACTS.reread;
      t.now = true;
      t.touched = this.step;
      t.strongest = t.fx = t.fy = t.fz = 0;
      t.speed = t.slide = 0;
      if (t.reading) t.points = 0;
    }
    t.fx += force.x * sign;
    t.fy += force.y * sign;
    t.fz += force.z * sign;
    const stronger = strength > t.strongest;
    if (!t.reading && (t.a.mover !== ra.mover || t.b.mover !== rb.mover)) {
      // Another limb of the same person.
      t.reading = true;
      t.points = 0;
    }
    if (t.reading && !this.read(t, c1, c2, ra, rb, swapped, stronger)) return;
    // Two cars may meet with more than one part: the strongest contact tells how.
    if (!stronger) return;
    t.strongest = strength;
    t.nx = (force.x / strength) * sign;
    t.ny = (force.y / strength) * sign;
    t.nz = (force.z / strength) * sign;
    t.a.part = ra.part;
    t.b.part = rb.part;
    this.measure(t);
    if (t.reading || !this.isBlow(t)) return;
    // Still together, but this is a new blow, maybe at another place.
    t.reading = true;
    t.points = 0;
    if (this.read(t, c1, c2, ra, rb, swapped, true)) this.measure(t);
  };

  /**
   * Notes where two colliders touch, for each side in the axes of its body, and (`middle`) the middle of it.
   * False if they have no point in common.
   */
  private read(
    t: Touch,
    c1: Collider,
    c2: Collider,
    ra: Role,
    rb: Role,
    swapped: boolean,
    middle: boolean,
  ): boolean {
    const m = this.meeting;
    m.clear();
    m.nearest = Infinity;
    this.world.contactPair(c1, c2, this.onManifold);
    if (m.count === 0) return false;
    t.readAt = this.step;
    const ofA = swapped ? m.of2 : m.of1;
    const ofB = swapped ? m.of1 : m.of2;
    for (let i = 0; i < m.count && t.points < MAX_POINTS; i++) {
      load(point, ofA, i);
      place(point, ra.at, ra.turn);
      if (hasPoint(t.a.at, t.points, point)) continue;
      store(point, t.a.at, t.points);
      load(point, ofB, i);
      place(point, rb.at, rb.turn);
      store(point, t.b.at, t.points);
      t.points++;
    }
    if (!middle) return true;
    setMiddle(t.a, swapped ? m.sum2 : m.sum1, m.weight, ra);
    setMiddle(t.b, swapped ? m.sum1 : m.sum2, m.weight, rb);
    return true;
  }

  private readonly onManifold = (manifold: TempContactManifold, flipped: boolean): void => {
    const m = this.meeting;
    for (let i = 0; i < manifold.numContacts(); i++) {
      const distance = manifold.contactDist(i);
      if (distance > CONTACTS.touching && distance >= m.nearest) continue;
      // So far only a point that is not quite there: this one is nearer.
      if (m.nearest > CONTACTS.touching) m.clear();
      m.nearest = Math.min(m.nearest, distance);
      // Meshes are solved with joined manifolds: their points come without an impulse.
      const w = manifold.contactImpulse(i) + 1e-6;
      m.weight += w;
      const n = m.count < MAX_POINTS ? m.count++ : -1;
      if (flipped ? manifold.localContactPoint2(i, point) : manifold.localContactPoint1(i, point)) {
        addTo(m.sum1, point, w);
        if (n >= 0) store(point, m.of1, n);
      }
      if (flipped ? manifold.localContactPoint1(i, point) : manifold.localContactPoint2(i, point)) {
        addTo(m.sum2, point, w);
        if (n >= 0) store(point, m.of2, n);
      }
    }
  };

  /** How fast the two came together and slide past each other, at the middle of where they touch. */
  private measure(t: Touch): void {
    this.speedAt(t.a, va);
    t.x = point.x;
    t.y = point.y;
    t.z = point.z;
    this.speedAt(t.b, vb);
    if (!t.b.mover) {
      t.x = point.x;
      t.y = point.y;
      t.z = point.z;
    }
    t.a.toward = va.x * t.nx + va.y * t.ny + va.z * t.nz;
    t.b.toward = -(vb.x * t.nx + vb.y * t.ny + vb.z * t.nz);
    t.speed = t.a.toward + t.b.toward;
    t.slide = Math.hypot(
      va.x - vb.x - t.speed * t.nx,
      va.y - vb.y - t.speed * t.ny,
      va.z - vb.z - t.speed * t.nz,
    );
  }

  /** Speed of a side before the step where it is touched. Leaves the place in `point`. */
  private speedAt(side: Side, out: Vector): void {
    const { mover: m, middle } = side;
    point.x = middle.x;
    point.y = middle.y;
    point.z = middle.z;
    out.x = out.y = out.z = 0;
    if (!m) return;
    m.body.translation(position);
    m.body.rotation(rotation);
    place(point, position, rotation);
    if (!m.awake) return;
    if (!m.dynamic) readSpeed(m);
    m.body.worldCom(centre);
    const rx = point.x - centre.x;
    const ry = point.y - centre.y;
    const rz = point.z - centre.z;
    out.x = m.vx + m.wy * rz - m.wz * ry;
    out.y = m.vy + m.wz * rx - m.wx * rz;
    out.z = m.vz + m.wx * ry - m.wy * rx;
  }

  /** They come together fast enough, and harder than what is left of the blow before. */
  private isBlow(t: Touch): boolean {
    const left = t.hardest * Math.exp(((t.hitAt - this.step) * this.dt) / CONTACTS.calm);
    return t.speed >= CONTACTS.minSpeed && t.speed > left;
  }

  /** How hard was the push, and is it a crash? */
  private weigh(t: Touch): void {
    t.impulse = Math.hypot(t.fx, t.fy, t.fz) * this.dt;
    t.a.dv = t.impulse / t.a.thing.mass;
    t.b.dv = t.impulse / t.b.thing.mass;
    if (!this.isBlow(t)) return;
    t.impact = true;
    t.hardest = t.speed;
    t.hitAt = this.step;
    if (t.b.toward < t.a.toward / 2) this.passOn(t.a.thing, t.b.thing);
    else if (t.a.toward < t.b.toward / 2) this.passOn(t.b.thing, t.a.thing);
  }

  /** `striker` drove into `struck`: what `struck` does next has the same cause. */
  private passOn(striker: Thing, struck: Thing): void {
    if (struck.mass === Infinity) return;
    const cause = this.causeOf(striker);
    struck.mover = cause === struck ? null : cause;
    struck.moverUntil = this.step + CONTACTS.causeLasts / this.dt;
  }

  private followSlide(t: Touch): void {
    const gap = CONTACTS.scrapeGap / this.dt;
    if (t.now && t.slide >= CONTACTS.scrapeSpeed) {
      if (t.slidTo < 0 || this.step - t.slidTo > gap) t.slidFrom = this.step;
      t.slidTo = this.step;
    }
    const sliding = t.slidTo >= 0 && this.step - t.slidTo <= gap;
    const on = t.scrape === 'starts' || t.scrape === 'lasts';
    if (on) t.scrape = sliding ? 'lasts' : 'ended';
    else t.scrape = sliding && (t.slidTo - t.slidFrom) * this.dt >= CONTACTS.scrapeAfter ? 'starts' : 'no';
    if (t.scrape !== 'no') t.scrapeSeconds = (t.slidTo - t.slidFrom) * this.dt;
  }

  private touchOf(one: Thing, two: Thing): Touch {
    for (const t of this.open)
      if ((t.a.thing === one && t.b.thing === two) || (t.a.thing === two && t.b.thing === one)) return t;
    const t = this.spare.pop() ?? new Touch();
    t.a.thing = one;
    t.b.thing = two;
    t.a.mover = t.b.mover = null;
    t.touched = t.readAt = -1;
    t.now = t.impact = false;
    t.hardest = t.hitAt = 0;
    t.slidFrom = t.slidTo = -1;
    t.scrape = 'no';
    t.scrapeSeconds = 0;
    this.open.push(t);
    return t;
  }

  private roleOf(collider: Collider): Role {
    const known = this.roles.get(collider.handle);
    if (known) return known;
    const body = collider.parent();
    this.register(
      body ? new Thing('debris', -1, 'metal', body.mass()) : new Thing('structure', -1, 'stone', Infinity),
      collider,
    );
    return this.roles.get(collider.handle) as Role;
  }

  private moverOf(body: RigidBody): Mover {
    const known = this.movers.find((m) => m.body === body);
    if (known) return known;
    const m: Mover = { body, dynamic: false, awake: true, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0 };
    this.movers.push(m);
    return m;
  }
}

function readSpeed(m: Mover): void {
  m.body.linvel(linear);
  m.body.angvel(angular);
  m.vx = linear.x;
  m.vy = linear.y;
  m.vz = linear.z;
  m.wx = angular.x;
  m.wy = angular.y;
  m.wz = angular.z;
}

function load(v: Vector, list: Float32Array, i: number): void {
  v.x = list[i * 3];
  v.y = list[i * 3 + 1];
  v.z = list[i * 3 + 2];
}

function store(v: Vector, list: Float32Array, i: number): void {
  list[i * 3] = v.x;
  list[i * 3 + 1] = v.y;
  list[i * 3 + 2] = v.z;
}

function addTo(sum: Vector, v: Vector, weight: number): void {
  sum.x += v.x * weight;
  sum.y += v.y * weight;
  sum.z += v.z * weight;
}

function hasPoint(list: Float32Array, count: number, v: Vector): boolean {
  for (let i = 0; i < count; i++) {
    const d = Math.abs(list[i * 3] - v.x) + Math.abs(list[i * 3 + 1] - v.y) + Math.abs(list[i * 3 + 2] - v.z);
    if (d < CONTACTS.samePoint) return true;
  }
  return false;
}

function setMiddle(side: Side, sum: Vector, weight: number, role: Role): void {
  const { middle } = side;
  middle.x = sum.x / weight;
  middle.y = sum.y / weight;
  middle.z = sum.z / weight;
  place(middle, role.at, role.turn);
  side.mover = role.mover;
}
