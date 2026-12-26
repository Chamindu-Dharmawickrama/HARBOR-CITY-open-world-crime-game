import * as THREE from 'three';
import type { Pedestrian } from '../../ai/pedestrians/pedestrian';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { BONE_INDEX } from '../../characters/rig/skeleton-def';
import { upOf } from '../../core/attitude';
import type { GameEvents } from '../../core/events';
import type { Rapier } from '../../physics/rapier';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { GlassState } from '../../vehicles/body/vehicle-view';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import type { PropType } from '../../world/gen/types';
import { CollisionRig, vehicleModel, type RigEvent, type RigOptions, type Solid } from './collision-rig';
import { auditWorld, type AuditFinding, type AuditRule } from './world-audit';

export const KMH = 1 / 3.6;

/** What a vehicle looks like at one moment. */
export interface VehicleState {
  /** m/s. */
  readonly speed: number;
  readonly velocity: { readonly x: number; readonly y: number; readonly z: number };
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  /** 1 = on its wheels, 0 = on its side, −1 = on its roof. */
  readonly up: number;
  /** Share of the engine's health left. */
  readonly engine: number;
  readonly glass: GlassState;
  readonly dented: boolean;
  readonly wheelsLost: number;
}

export function stateOf(v: VehicleInstance): VehicleState {
  const p = v.sim.body.translation();
  const l = v.sim.body.linvel();
  const sim = v.sim;
  return {
    speed: Math.hypot(l.x, l.y, l.z),
    velocity: { x: l.x, y: l.y, z: l.z },
    position: { x: p.x, y: p.y, z: p.z },
    up: upOf(sim.body.rotation()),
    engine: v.engineHealth / v.def.durability,
    glass: v.view.glass,
    dented: v.view.dented,
    wheelsLost: sim instanceof RaycastVehicle ? sim.wheels.filter((w) => w.detached).length : 0,
  };
}

/** Distance from the vehicle's origin (between the axles) to its front bumper. */
export function noseOf(model: string): number {
  const def = vehicleModel(model);
  return def.length - def.rearOverhang - def.wheelbase / 2;
}

/** What the vehicle drives into. */
export type Obstacle =
  /** `angle`: between the path and the face of the wall (90 = head-on). `overlap`: share of the front it covers. */
  | { kind: 'wall'; angle?: number; overlap?: number }
  | { kind: 'prop'; type: PropType }
  /** `yaw`: heading (degrees; 0 = the same way, 180 = head-on). */
  | { kind: 'car'; model: string; yaw?: number; speed?: number }
  /** Moves on their own feet, or belongs to the crowd. */
  | { kind: 'person'; crowd?: boolean }
  | { kind: 'player' };

export interface CrashSpec extends Pick<RigOptions, 'hz' | 'timeScale' | 'seed'> {
  model?: string;
  /** m/s. */
  speed: number;
  into: Obstacle;
  /** The vehicle passes this far beside the obstacle's centre (m, + = left of the path). */
  offset?: number;
  /** Simulated seconds after the vehicle has reached the obstacle. */
  seconds?: number;
  /** Somebody sits at the wheel. */
  driver?: boolean;
}

/** What happened to the person in the way. */
export interface Struck {
  readonly healthLost: number;
  /** Thrown off their feet at some point. */
  readonly fell: boolean;
  /** Distance from where they stood (m). */
  readonly moved: number;
}

export interface CrashReport {
  readonly rig: CollisionRig;
  readonly vehicle: VehicleInstance;
  readonly other: VehicleInstance | null;
  /** The last step before the vehicle's speed changed by more than driving explains, and a quarter second later. */
  readonly before: VehicleState;
  readonly after: VehicleState;
  /** At the end of the run. */
  readonly end: VehicleState;
  readonly otherBefore: VehicleState | null;
  readonly otherAfter: VehicleState | null;
  readonly otherEnd: VehicleState | null;
  /** The person in the way (`into`: person or player). */
  readonly struck: Struck | null;
  /** Whoever sits at the wheel (`driver`). */
  readonly driver: NpcCharacter | null;
  /** Step of the first contact, or of reaching the obstacle when nothing was felt. */
  readonly contactStep: number;
  /** The change of speed was a contact, not only the moment of arrival. */
  readonly felt: boolean;
  /** Everything raised since the vehicle set off. */
  readonly events: readonly RigEvent[];
  eventsOf<K extends keyof GameEvents>(type: K): { step: number; data: GameEvents[K] }[];
}

/** A change of speed beyond this within one step is a contact (m/s; full braking gives about 0.17). */
const CONTACT = 0.25;
/** Where the face of the obstacle is. */
const FACE = 40;

/** Drives a vehicle into something along +Z and reports what happened. */
export function crash(rapier: Rapier, spec: CrashSpec): CrashReport {
  const model = spec.model ?? 'meridian';
  const { into, speed } = spec;
  const x = -(spec.offset ?? 0);
  const rig = new CollisionRig(rapier, {
    hz: spec.hz,
    timeScale: spec.timeScale,
    seed: spec.seed,
    solids: into.kind === 'wall' ? [wallFor(model, into)] : [],
    props: into.kind === 'prop' ? [{ type: into.type, x: 0, z: FACE }] : [],
    crowd: into.kind === 'person' && into.crowd ? { x: 0, z0: -20, z1: 100, people: 0 } : undefined,
    player: into.kind === 'player' ? { x: 0, z: FACE } : undefined,
  });
  let other: VehicleInstance | null = null;
  if (into.kind === 'car') {
    const yaw = ((into.yaw ?? 0) * Math.PI) / 180;
    // Its near side lies on the obstacle line whichever way it stands.
    const def = vehicleModel(into.model);
    const reach =
      Math.abs(Math.cos(yaw)) * (Math.cos(yaw) > 0 ? def.length - noseOf(into.model) : noseOf(into.model)) +
      (Math.abs(Math.sin(yaw)) * def.width) / 2;
    const at = { x: 0, z: FACE + reach, yaw };
    other = into.speed ? rig.roll(into.model, at, into.speed) : rig.park(into.model, at);
  }
  let npc: NpcCharacter | null = null;
  if (into.kind === 'person')
    npc = into.crowd ? rig.pedestrian({ x: 0, z: FACE }) : rig.person({ x: 0, z: FACE });
  // Things find their stand before the vehicle comes.
  if (into.kind !== 'wall' && into.kind !== 'prop') rig.run(1);

  const lead = 0.35 * speed + 0.6;
  const vehicle = rig.roll(model, { x, z: FACE - noseOf(model) - lead }, speed);
  const driver = spec.driver ? rig.driver(vehicle) : null;
  const arrival = rig.step + Math.ceil((lead / speed) * 60) + 2;
  const states: VehicleState[] = [];
  const others: VehicleState[] = [];
  const first = rig.step;
  const { player } = rig;
  const place = npc?.motor.position ?? player?.motor.position ?? null;
  const stood = place && { ...place };
  let fell = false;
  const record = (): void => {
    states.push(stateOf(vehicle));
    if (other) others.push(stateOf(other));
    fell ||= (npc ?? player)?.knockedDown ?? false;
  };
  rig.run((arrival - first) / 60 + (spec.seconds ?? 1.5), record);

  let index = -1;
  for (let i = 1; i < states.length && index < 0; i++) {
    const a = states[i - 1].velocity;
    const b = states[i].velocity;
    if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > CONTACT) index = i;
  }
  const felt = index >= 0;
  if (!felt) index = arrival - first;
  const later = Math.min(states.length - 1, index + 15);
  return {
    rig,
    vehicle,
    other,
    before: states[index - 1],
    after: states[later],
    end: states[states.length - 1],
    otherBefore: others[index - 1] ?? null,
    otherAfter: others[later] ?? null,
    otherEnd: others[others.length - 1] ?? null,
    struck: place &&
      stood && {
        healthLost: 100 - (npc?.health ?? player?.vitals.health ?? 100),
        fell,
        moved: Math.hypot(place.x - stood.x, place.z - stood.z),
      },
    driver,
    contactStep: first + 1 + index,
    felt,
    events: rig.events.filter((e) => e.step > first),
    eventsOf: (type) => rig.eventsOf(type).filter((e) => e.step > first),
  };
}

function wallFor(model: string, wall: { angle?: number; overlap?: number }): Solid {
  const thickness = 0.5;
  const length = 30;
  if (wall.overlap !== undefined && wall.overlap < 1) {
    // Covers the left part of the front (+X), so that a corner hits first.
    const half = vehicleModel(model).width / 2;
    const edge = half - 2 * half * wall.overlap;
    return { at: [edge + length, 2, FACE + thickness], half: [length, 2, thickness] };
  }
  // The face goes through the obstacle line at the vehicle's path.
  const yaw = ((90 - (wall.angle ?? 90)) * Math.PI) / 180;
  return {
    at: [Math.sin(yaw) * thickness, 2, FACE + Math.cos(yaw) * thickness],
    half: [length, 2, thickness],
    yaw,
  };
}

/** Lets a vehicle fall from `height` m onto its roof, side or wheels and reports how it ended. */
export function drop(
  rapier: Rapier,
  spec: { model: string; height: number; onto: 'roof' | 'side' | 'wheels' },
): { rig: CollisionRig; vehicle: VehicleInstance; end: VehicleState; impactSpeed: number } {
  const rig = new CollisionRig(rapier);
  const { height, width } = vehicleModel(spec.model);
  const vehicle = rig.park(spec.model, { x: 0, z: 0 });
  const roll = spec.onto === 'roof' ? Math.PI : spec.onto === 'side' ? Math.PI / 2 : 0;
  const lift = spec.onto === 'roof' ? height : spec.onto === 'side' ? width / 2 : 0;
  const { body } = vehicle.sim;
  body.setTranslation({ x: 0, y: spec.height + lift, z: 0 }, true);
  body.setRotation({ x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) }, true);
  vehicle.sim.settle();
  let impactSpeed = 0;
  rig.run(4, () => (impactSpeed = Math.max(impactSpeed, -body.linvel().y)));
  return { rig, vehicle, end: stateOf(vehicle), impactSpeed };
}

/** Centre of the dents in a vehicle's body, in its own frame (m), and their greatest depth. */
export function dentOf(v: VehicleInstance): { x: number; y: number; z: number; depth: number } | null {
  if (!v.view.dented) return null;
  const now = v.view.dentedGeometry().getAttribute('position').array;
  const was = v.view.model.geometry.getAttribute('position').array;
  const centre = { x: 0, y: 0, z: 0, depth: 0 };
  let sum = 0;
  for (let i = 0; i < now.length; i += 3) {
    const d2 = (now[i] - was[i]) ** 2 + (now[i + 1] - was[i + 1]) ** 2 + (now[i + 2] - was[i + 2]) ** 2;
    if (d2 === 0) continue;
    centre.x += was[i] * d2;
    centre.y += was[i + 1] * d2;
    centre.z += was[i + 2] * d2;
    sum += d2;
    centre.depth = Math.max(centre.depth, Math.sqrt(d2));
  }
  if (sum === 0) return null;
  centre.x /= sum;
  centre.y /= sum;
  centre.z /= sum;
  return centre;
}

/** Someone who is thrown over, and how it ended. */
export interface Fall {
  readonly who: NpcCharacter;
  /** Got up again. */
  readonly stood: boolean;
  /** Where the hips lay, and where they stood up. */
  readonly lay: { x: number; y: number; z: number } | null;
  readonly up: { x: number; y: number; z: number } | null;
  /** What was wrong while they lay and in the second after they stood up. */
  readonly findings: readonly AuditFinding[];
}

/**
 * Throws people over with the given velocities (m/s), all at once, and follows them until everyone
 * stands again. The rig may hold anything they can land on. The limit on simulated bodies is lifted
 * unless `budget` says otherwise, so that each fall ends by itself.
 */
export function throwOver(
  rig: CollisionRig,
  people: readonly { who: NpcCharacter; velocity: readonly [number, number, number] }[],
  options: { budget?: number; seconds?: number } = {},
): Fall[] {
  const { npcs, manager } = rig.vehicles;
  npcs.maxRagdolls = options.budget ?? people.length;
  const falls = people.map(({ who }) => ({
    who,
    stood: false,
    lay: null as Fall['lay'],
    up: null as Fall['up'],
    findings: [] as AuditFinding[],
    watch: 60,
  }));
  const byName = new Map(falls.map((f) => [`person ${f.who.entity}`, f]));
  for (const { who, velocity } of people) npcs.knockDown(who, velocity[0], velocity[1], velocity[2]);
  rig.runUntil(options.seconds ?? 16, () => {
    for (const f of falls) {
      const { who } = f;
      if (who.state === 'down' && !f.lay) {
        const hips = who.view.bonePosition(BONE_INDEX.hips, new THREE.Vector3());
        f.lay = { x: hips.x, y: hips.y, z: hips.z };
      }
      // Whoever owns a person (crowd, fight, police) lets them get up when their time has come.
      if (who.state === 'down' && who.timer <= 0) who.getUp();
      if (f.lay && !who.knockedDown) {
        f.up ??= { ...who.motor.position };
        f.stood = true;
        f.watch--;
      }
    }
    // Ten looks per second are enough: whoever lies or stands wrongly does so for a while.
    const audit = rig.step % 6 === 0 ? auditWorld({ physics: rig.engine.physics, npcs, manager }) : [];
    for (const finding of audit) {
      const f = byName.get(finding.who);
      if (f && !f.findings.some((x) => x.rule === finding.rule && x.amount >= finding.amount))
        f.findings.push(finding);
    }
    return falls.every((f) => f.watch <= 0);
  });
  return falls;
}

/** The largest amount by which one rule was broken in some falls (0: never). */
export function worst(falls: readonly Fall[], rule: AuditRule): number {
  return Math.max(0, ...falls.flatMap((f) => f.findings.filter((x) => x.rule === rule).map((x) => x.amount)));
}

export interface CrowdReport {
  readonly rig: CollisionRig;
  readonly vehicle: VehicleInstance;
  /** How far the vehicle was moved (m), and the highest speed people gave it (m/s). */
  readonly moved: number;
  readonly topSpeed: number;
  readonly end: VehicleState;
  /** Share of the time each person spent inside the vehicle's outline. */
  readonly inside: number;
  /** How often somebody got from one side of it to the other. */
  readonly passed: number;
  readonly people: number;
}

/** People of the crowd walk (or run away) along a sidewalk with a vehicle parked across it. */
export function crowdPast(
  rapier: Rapier,
  spec: {
    model: string;
    people: number;
    seconds: number;
    panic?: boolean;
    seed?: number;
    solids?: readonly Solid[];
  },
): CrowdReport {
  const rig = new CollisionRig(rapier, {
    seed: spec.seed,
    solids: spec.solids,
    crowd: { x: 0, z0: -120, z1: 120, people: spec.people },
  });
  const vehicle = rig.park(spec.model, { x: 0, z: 0, yaw: Math.PI / 2 });
  const { def, sim } = vehicle;
  rig.run(3);
  const start = stateOf(vehicle).position;
  const { crowd } = rig;
  if (spec.panic) crowd?.panic(0, -100, 400);
  let topSpeed = 0;
  let inside = 0;
  let samples = 0;
  let passed = 0;
  const sides = new Map<Pedestrian, number>();
  rig.run(spec.seconds, () => {
    topSpeed = Math.max(topSpeed, sim.speed);
    const p = sim.body.translation();
    for (const ped of crowd?.peds ?? []) {
      samples++;
      const side = Math.sign(ped.pos.z - p.z);
      if (sides.get(ped) === -side) passed++;
      sides.set(ped, side);
      if (Math.abs(ped.pos.x - p.x) < def.length / 2 - 0.2 && Math.abs(ped.pos.z - p.z) < def.width / 2 - 0.1)
        inside++;
    }
  });
  const end = stateOf(vehicle);
  return {
    rig,
    vehicle,
    moved: Math.hypot(end.position.x - start.x, end.position.z - start.z),
    topSpeed,
    end,
    inside: inside / Math.max(1, samples),
    passed,
    people: crowd?.count ?? 0,
  };
}
