import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { MOTOR } from '../controller/character-motor';
import { approach, paceOf } from '../controller/ground-speed';
import { Animator, courseOf, emptyAnimatorInput } from './animator';
import { buildClipLibrary } from './clip-library';
import { NEUTRAL_STYLE } from './motion-style';
import { Pose } from './pose';
import { poseJoints } from './pose-fk';

const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
const DT = 1 / 60;
const DEG = Math.PI / 180;
const SOLE = [new THREE.Vector3(0, -0.08, -0.05), new THREE.Vector3(0, -0.08, 0.128)];
/** A sole this close to the ground stands on it (m); a foot about to land is still moving a little above that. */
const DOWN = 0.0025;

interface Wish {
  /** Velocity that is asked for (m/s) and the way to look (rad; null = as before). */
  x: number;
  z: number;
  yaw: number | null;
}

/** Somebody who moves the way the player's motor does, with both feet watched. */
class Walker {
  readonly animator = new Animator(library, { style: { ...NEUTRAL_STYLE, shiftEvery: 1e6 } });
  readonly pose = new Pose();
  readonly velocity = { x: 0, z: 0 };
  readonly root = new THREE.Vector3();
  yaw = 0;
  /** Farthest a standing foot has moved (m), and the steps taken. */
  slip = 0;
  steps = 0;
  private readonly input = emptyAnimatorInput();
  private speed = 0;
  private readonly stood: (THREE.Vector3[] | null)[] = [null, null];
  private readonly landed = [true, true];
  /** Deepest a sole has been below the ground (m). */
  sunk = 0;
  private readonly drift = [
    [0, 0],
    [0, 0],
  ];

  run(seconds: number, wish: Wish): this {
    for (let t = 0; t < seconds - 1e-9; t += DT) this.step(wish);
    return this;
  }

  private step(wish: Wish): void {
    const v = this.velocity;
    approach(v, wish.x, wish.z, paceOf(v.x, v.z, wish.x, wish.z) * DT);
    const face = wish.yaw ?? (Math.hypot(wish.x, wish.z) > 0.1 ? Math.atan2(wish.x, wish.z) : this.yaw);
    const turn = Math.atan2(Math.sin(face - this.yaw), Math.cos(face - this.yaw));
    this.yaw += Math.max(-MOTOR.turnRate * DT, Math.min(MOTOR.turnRate * DT, turn));
    this.root.x += v.x * DT;
    this.root.z += v.z * DT;
    this.speed += (Math.hypot(v.x, v.z) - this.speed) * (1 - Math.exp(-20 * DT));
    const input = this.input;
    input.speed = this.speed;
    input.course = courseOf(v.x, v.z, this.yaw);
    input.heading = this.yaw;
    input.x = this.root.x;
    input.z = this.root.z;
    this.animator.update(input, DT, this.pose);
    this.watch();
  }

  /** The soles of a foot in the world. */
  soles(foot: number): THREE.Vector3[] {
    const joints = poseJoints(this.pose);
    const bone = foot === 0 ? 'footL' : 'footR';
    const up = new THREE.Vector3(0, 1, 0);
    return SOLE.map((p) =>
      p
        .clone()
        .applyQuaternion(joints.rotation[bone])
        .add(joints.position[bone])
        .applyAxisAngle(up, this.yaw)
        .add(this.root),
    );
  }

  private watch(): void {
    for (const foot of [0, 1]) {
      const now = this.soles(foot);
      const from = this.stood[foot];
      this.sunk = Math.max(this.sunk, -now[0].y, -now[1].y);
      if (Math.min(now[0].y, now[1].y) > DOWN) {
        this.stood[foot] = null;
        this.landed[foot] = false;
        continue;
      }
      // The picture in which it touches down belongs to the swing.
      if (!this.landed[foot]) {
        this.landed[foot] = true;
        continue;
      }
      if (!from) {
        this.stood[foot] = now;
        this.drift[foot].fill(0);
        this.steps++;
        continue;
      }
      now.forEach((p, k) => {
        this.drift[foot][k] = Math.max(this.drift[foot][k], Math.hypot(p.x - from[k].x, p.z - from[k].z));
      });
      this.slip = Math.max(this.slip, Math.min(...this.drift[foot]));
    }
  }
}

const STAND: Wish = { x: 0, z: 0, yaw: null };
const RUN: Wish = { x: 0, z: MOTOR.runSpeed, yaw: null };

/** Already walking or running for a while. */
function settled(w: Walker, speed: number): Walker {
  w.run(2, { x: 0, z: speed, yaw: null });
  w.slip = 0;
  w.sunk = 0;
  return w;
}

/** A person who has been standing for a moment. */
function standing(): Walker {
  const w = new Walker().run(1.5, STAND);
  w.slip = 0;
  return w;
}

describe('REG-C04: starting, stopping and turning', () => {
  it('whatever is pressed shows within 100 ms', () => {
    for (const wish of [RUN, { x: 0, z: 1.6, yaw: null }, { x: 0, z: 0, yaw: Math.PI }]) {
      const still = standing();
      const w = standing();
      still.run(0.1, STAND);
      w.run(0.1, wish);
      let most = 0;
      for (const foot of [0, 1]) {
        w.soles(foot).forEach((p, k) => (most = Math.max(most, p.distanceTo(still.soles(foot)[k]))));
      }
      const head = (x: Walker): THREE.Vector3 =>
        poseJoints(x.pose)
          .position.head.applyAxisAngle(new THREE.Vector3(0, 1, 0), x.yaw)
          .add(x.root);
      most = Math.max(most, head(w).distanceTo(head(still)), Math.abs(w.yaw));
      expect(most, JSON.stringify(wish)).toBeGreaterThan(0.05);
    }
  });

  const cases: [string, (w: Walker) => void][] = [
    // Nothing changes: what the measure says about a gait that is right (REG-C03).
    ['walking on', (w) => settled(w, 1.6).run(2, { x: 0, z: 1.6, yaw: null })],
    ['running on', (w) => settled(w, 4.6).run(2, RUN)],
    ['from standing to a walk', (w) => w.run(1.5, { x: 0, z: 1.6, yaw: null })],
    ['from standing to a run', (w) => w.run(1.5, RUN)],
    ['from standing to a run to the side', (w) => w.run(1.5, { x: 4.6, z: 0, yaw: 0 })],
    ['from a walk to standing', (w) => w.run(2, { x: 0, z: 1.6, yaw: null }).run(1.5, STAND)],
    ['from a run to standing', (w) => w.run(2, RUN).run(1.5, STAND)],
    ['from a run to standing, a little later', (w) => w.run(2.2, RUN).run(1.5, STAND)],
    ['turning by 90° on the spot', (w) => w.run(1.5, { x: 0, z: 0, yaw: 90 * DEG })],
    ['turning by 180° on the spot', (w) => w.run(2, { x: 0, z: 0, yaw: 180 * DEG })],
    [
      'turning slowly on the spot',
      (w) => {
        for (let deg = 0; deg <= 120; deg += 2) w.run(1 / 30, { x: 0, z: 0, yaw: deg * DEG });
        w.run(1, STAND);
      },
    ],
    ['running and turning back', (w) => w.run(2, RUN).run(1.5, { x: 0, z: -4.6, yaw: null })],
  ];
  for (const [name, act] of cases) {
    it(`the feet do not slide: ${name}`, () => {
      const w = standing();
      act(w);
      expect(w.slip).toBeLessThan(0.05);
      expect(w.sunk).toBeLessThan(0.02);
      // They end up under the body.
      const feet = [0, 1].map((f) => w.soles(f)[0]);
      if (Math.hypot(w.velocity.x, w.velocity.z) < 0.1) {
        for (const p of feet) expect(Math.hypot(p.x - w.root.x, p.z - w.root.z)).toBeLessThan(0.32);
        const toe = w.soles(0)[1].sub(feet[0]);
        const off = Math.atan2(toe.x, toe.z) - w.yaw;
        expect(Math.abs(Math.atan2(Math.sin(off), Math.cos(off)))).toBeLessThan(50 * DEG);
      }
    });
  }
});
