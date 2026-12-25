import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildClipLibrary } from '../../characters/anim/clip-library';
import { NpcManager } from '../../characters/npc/npc-manager';
import { randomAppearance } from '../../characters/rig/appearance';
import { createCharacterMaterial } from '../../characters/rig/character-mesh';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { CITY } from '../../content/city';
import { PASTIMES } from '../../content/pastimes';
import { ARCHETYPES } from '../../content/population';
import { REACTION_TABLE } from '../../content/reactions';
import { STIMULI } from '../../content/senses';
import { EventBus, type GameEvents } from '../../core/events';
import { wrapAngle } from '../../core/math';
import { World } from '../../ecs/world';
import { PhysicsWorld } from '../../physics/physics-world';
import { loadRapier, type Rapier } from '../../physics/rapier';
import type { VehicleManager } from '../../vehicles/vehicle-manager';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { LaneNetwork } from '../traffic/lane-network';
import { Walk } from '../traffic/signals';
import { Nearby } from '../nearby';
import { StimulusBoard } from '../senses/stimulus';
import { Crowd } from './crowd';
import type { ArchetypeId, Pedestrian } from './pedestrian';
import { pastimePlaces } from './pastime-places';
import { SidewalkNav } from './sidewalk-nav';
import { WalkingLine } from './walking-line';

let rapier: Rapier;
let model: CityModel;
let nav: SidewalkNav;
beforeAll(async () => {
  rapier = await loadRapier();
  model = generateCity(CITY, 74613);
  const net = new LaneNetwork(model.layout);
  nav = new SidewalkNav(model.layout, (x, z) => model.terrain.districtAt(x, z), net.internalEdges);
});

const DT = 1 / 60;
const IDS = Object.keys(ARCHETYPES) as ArchetypeId[];

/** A downtown crowd with no traffic and no ground colliders (heights come from the sidewalk graph). */
function setup(seed: number) {
  const physics = new PhysicsWorld(rapier);
  const bus = new EventBus<GameEvents>();
  const npcs = new NpcManager(
    physics,
    { waterLevel: -10, isWater: () => false },
    new World(1 << 12),
    new THREE.Scene(),
    buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION),
    createCharacterMaterial(),
  );
  let time = 0;
  const vehicles = { vehicles: [] } as unknown as VehicleManager;
  const stimuli = new StimulusBoard(STIMULI);
  const crowd = new Crowd(
    {
      nav,
      walkingLine: new WalkingLine(model.layout.props, nav, { widthAt: () => 3 }),
      npcs,
      vehicles,
      doors: [],
      pastimes: PASTIMES,
      places: pastimePlaces(model.layout),
      gone: () => false,
      nearby: new Nearby(npcs, vehicles),
      stimuli,
      light: () => 1,
      reactions: REACTION_TABLE,
      physics,
      bus,
      seed,
      archetypes: ARCHETYPES,
      pickArchetype: (_d, rng) => IDS[rng.int(0, IDS.length)],
      appearance: (rng) => randomAppearance(rng),
      // Short signal cycles, offset per crosswalk: WALK often changes while people walk up to it.
      walkSignal: (cw) => {
        if (!cw.signalized) return null;
        const t = (time + cw.id * 7.3) % 20;
        return t < 8 ? Walk.walk : t < 11 ? Walk.flash : Walk.dont;
      },
      view: () => ({ x: 560, y: 4, z: 430, fx: 0, fz: -1, cosHalfFov: 0.5 }),
      target: () => 36,
      player: () => null,
    },
    { maxPeds: 40, spawnMin: 25, spawnMax: 90, despawn: 120 },
  );
  const senses = crowd.createSensesSystem();
  const crowdSystem = crowd.createSystem();
  const npcSystem = npcs.createFixedSystem();
  const step = (): void => {
    time += DT;
    senses.fixedUpdate?.({ dt: DT, tick: 0, time });
    crowdSystem.fixedUpdate?.({ dt: DT, tick: 0, time });
    npcSystem.fixedUpdate?.({ dt: DT, tick: 0, time });
    physics.step();
    bus.flush();
  };
  return { crowd, step, stimuli };
}

interface Track {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  ticks: number;
}

interface MotionReport {
  worstAccel: number;
  worstAt: string;
  worstSpeed: number;
  worstTurn: number;
  samples: number;
}

/** Runs the crowd and measures every pedestrian's motion per tick (after its first two ticks). */
function measure(crowd: Crowd, step: () => void, seconds: number, at?: (tick: number) => void): MotionReport {
  const tracks = new Map<Pedestrian, Track>();
  const r: MotionReport = { worstAccel: 0, worstAt: '', worstSpeed: 0, worstTurn: 0, samples: 0 };
  for (let tick = 0; tick < seconds * 60; tick++) {
    at?.(tick);
    step();
    for (const p of crowd.peds) {
      const t = tracks.get(p);
      if (!t) {
        tracks.set(p, { x: p.pos.x, z: p.pos.z, vx: 0, vz: 0, yaw: p.yaw, ticks: 0 });
        continue;
      }
      const vx = (p.pos.x - t.x) / DT;
      const vz = (p.pos.z - t.z) / DT;
      if (t.ticks > 1 && !p.npc.knockedDown) {
        // Change of the velocity vector in one tick (speed and direction), as an acceleration.
        const accel = Math.hypot(vx - t.vx, vz - t.vz) / DT;
        if (accel > r.worstAccel) {
          r.worstAccel = accel;
          r.worstAt =
            `t ${(tick * DT).toFixed(2)} s ped ${p.slot} ${p.state} ${p.archetype.id} speed ` +
            `${Math.hypot(t.vx, t.vz).toFixed(2)} → ${Math.hypot(vx, vz).toFixed(2)} (path ${p.curSpeed.toFixed(2)})`;
        }
        // Body speed against the speed along the path (a companion may walk faster than its own pace).
        r.worstSpeed = Math.max(r.worstSpeed, Math.hypot(vx, vz) / Math.max(0.5, p.curSpeed));
        r.worstTurn = Math.max(r.worstTurn, Math.abs(wrapAngle(p.yaw - t.yaw)) / DT);
        r.samples++;
      }
      t.x = p.pos.x;
      t.z = p.pos.z;
      t.vx = vx;
      t.vz = vz;
      t.yaw = p.yaw;
      t.ticks++;
    }
  }
  return r;
}

const describeReport = (r: MotionReport, crowd: Crowd): string =>
  `worst accel ${r.worstAccel.toFixed(1)} m/s² (${r.worstAt}); fastest ${r.worstSpeed.toFixed(2)} × path speed; ` +
  `worst turn ${r.worstTurn.toFixed(1)} rad/s; ${r.samples} samples; ${JSON.stringify(crowd.stats)}`;

describe('crowd motion', () => {
  it('walks without pops: limited accelerations, no teleports, smooth turns', () => {
    const { crowd, step } = setup(5);
    const r = measure(crowd, step, 60);
    const report = describeReport(r, crowd);
    expect(r.samples, report).toBeGreaterThan(60 * 60 * 20);
    expect(crowd.stats.walkCrossings + crowd.stats.unsignalledCrossings, report).toBeGreaterThan(5);
    // Joggers round corners at 3.5 m/s; walkers stay far below this.
    expect(r.worstAccel, report).toBeLessThan(12);
    // Never faster than the path plus a catch-up after a corner or a sidestep.
    expect(r.worstSpeed, report).toBeLessThan(1.3);
    expect(r.worstTurn, report).toBeLessThanOrEqual(7.01);
  });

  it('panics at a shot without pops: startled stops, turning round and running off stay continuous', () => {
    const { crowd, step, stimuli } = setup(9);
    const r = measure(crowd, step, 40, (tick) => {
      if (tick !== 60 * 15) return;
      // A gunshot among the crowd nearest the view point.
      let best = crowd.peds[0];
      for (const p of crowd.peds)
        if (Math.hypot(p.pos.x - 560, p.pos.z - 430) < Math.hypot(best.pos.x - 560, best.pos.z - 430))
          best = p;
      stimuli.raise('shot', best.pos.x + 3, best.pos.y + 1.4, best.pos.z);
    });
    const panicked = crowd.stats.panics;
    const report = `${panicked} panicked; ${describeReport(r, crowd)}`;
    expect(panicked, report).toBeGreaterThan(8);
    expect(r.worstAccel, report).toBeLessThan(16);
    expect(r.worstTurn, report).toBeLessThanOrEqual(7.01);
  });
});

describe('people arriving', () => {
  it('come one per step, companions too, and the street still fills', () => {
    const { crowd, step } = setup(5);
    let most = 0;
    const run = (seconds: number): void => {
      for (let tick = 0; tick < seconds * 60; tick++) {
        const before = crowd.stats.spawned;
        step();
        most = Math.max(most, crowd.stats.spawned - before);
      }
    };
    run(8);
    expect(crowd.peds.length).toBeGreaterThan(30);
    // The first seconds are over: from now on people come only where nobody looks.
    crowd.clear();
    run(12);
    expect(crowd.peds.length).toBeGreaterThan(30);
    expect(crowd.peds.some((p) => p.leader !== null)).toBe(true);
    expect(most).toBe(1);
  });
});
