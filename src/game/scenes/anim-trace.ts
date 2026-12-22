import * as THREE from 'three';
import type { CharacterMotor } from '../../characters/controller/character-motor';
import type { NpcManager } from '../../characters/npc/npc-character';
import type { CharacterView } from '../../characters/rig/character-view';
import { BONE_INDEX, type BoneName } from '../../characters/rig/skeleton-def';
import { numberArg } from '../../debug/command-registry';
import type { Engine } from '../engine';

/** Bones whose local rotation is traced (degrees, XYZ Euler). */
const TRACED: readonly BoneName[] = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'upperArmL',
  'lowerArmL',
  'upperLegL',
  'lowerLegL',
  'footL',
];

interface Subject {
  readonly kind: 'player' | 'npc';
  readonly view: CharacterView;
  readonly motor: CharacterMotor;
  readonly dt: number[];
  readonly speed: number[];
  readonly heading: number[];
  readonly root: number[][];
  readonly hipsY: number[];
  readonly stride: () => number;
  readonly strides: number[];
  readonly angles: Record<string, number[][]>;
  /** Motor per fixed step: x, y, z, yaw, speed (what the render interpolates between). */
  readonly ticks: number[][];
}

const euler = new THREE.Euler();

/**
 * Dev tool: records what people's skeletons do frame by frame (root, speed and heading fed to the
 * animator, local bone rotations after IK, animation stride) for the player and the nearest NPCs,
 * and the player's motor height per fixed step, to find jitter. `animtrace [seconds] [npcs]`
 * starts a recording; probe `animTrace` returns it.
 */
export function setupAnimTrace(
  engine: Engine,
  player: { view: CharacterView; motor: CharacterMotor },
  npcs: NpcManager,
): void {
  let subjects: Subject[] = [];
  let left = 0;
  // The player's motor per fixed step (what the render interpolates between).
  let ticks: { y: number[]; grounded: boolean[]; vy: number[] } = { y: [], grounded: [], vy: [] };
  const subject = (
    kind: Subject['kind'],
    view: CharacterView,
    motor: CharacterMotor,
    stride: () => number,
  ): Subject => ({
    kind,
    view,
    motor,
    stride,
    strides: [],
    dt: [],
    speed: [],
    heading: [],
    root: [],
    hipsY: [],
    angles: Object.fromEntries(TRACED.map((b) => [b, []])),
    ticks: [],
  });
  engine.commands.register({
    name: 'animtrace',
    usage: 'animtrace [seconds] [npcs]',
    help: 'Record skeleton motion of the player and the nearest NPCs (probe animTrace)',
    run: (args) => {
      const seconds = numberArg(args, 0, 'seconds', 3);
      const count = numberArg(args, 1, 'npcs', 6);
      const p = player.view.root.position;
      const near = npcs.npcs
        .filter((n) => n.alive && !n.seat && !n.ragdoll)
        .sort((a, b) => a.view.root.position.distanceToSquared(p) - b.view.root.position.distanceToSquared(p))
        .slice(0, count);
      subjects = [
        subject('player', player.view, player.motor, () => 1),
        ...near.map((n) => subject('npc', n.view, n.motor, () => n.animStride)),
      ];
      left = seconds;
      ticks = { y: [], grounded: [], vy: [] };
      return `Tracing ${subjects.length} people for ${seconds} s.`;
    },
  });
  engine.scheduler.addFixed({
    name: 'animTraceTicks',
    phase: 'late',
    fixedUpdate: () => {
      if (left <= 0) return;
      ticks.y.push(player.motor.position.y);
      ticks.grounded.push(player.motor.grounded);
      ticks.vy.push(player.motor.velocity.y);
      for (const s of subjects) {
        const m = s.motor;
        s.ticks.push([m.position.x, m.position.y, m.position.z, m.yaw, m.speed]);
      }
    },
  });
  engine.scheduler.addRender({
    name: 'animTrace',
    phase: 'ui',
    renderUpdate: (ctx) => {
      if (left <= 0) return;
      left -= ctx.frameSeconds;
      for (const s of subjects) {
        const r = s.view.root;
        s.dt.push(ctx.frameSeconds);
        s.speed.push(s.motor.speed);
        s.heading.push(s.view.heading);
        s.root.push([r.position.x, r.position.y, r.position.z]);
        const bones = s.view.rig.bones;
        s.hipsY.push(bones[BONE_INDEX.hips].position.y);
        s.strides.push(s.stride());
        for (const name of TRACED) {
          euler.setFromQuaternion(bones[BONE_INDEX[name]].quaternion, 'XYZ');
          s.angles[name].push([
            THREE.MathUtils.radToDeg(euler.x),
            THREE.MathUtils.radToDeg(euler.y),
            THREE.MathUtils.radToDeg(euler.z),
          ]);
        }
      }
    },
  });
  engine.probes.register('animTrace', () => ({
    recording: left > 0,
    ticks,
    subjects: subjects.map((s) => ({
      kind: s.kind,
      near: s.view.near,
      dt: s.dt,
      speed: s.speed,
      heading: s.heading,
      root: s.root,
      hipsY: s.hipsY,
      strides: s.strides,
      angles: s.angles,
      ticks: s.ticks,
    })),
  }));
}
