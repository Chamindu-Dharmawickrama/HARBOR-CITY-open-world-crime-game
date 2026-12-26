import * as THREE from 'three';
import { clamp } from '../../core/math';

/** Movement of the picture after a blow. Everything is turning: the camera stays where it is, so it cannot get into a wall. */
export const SHAKE = {
  /** Furthest the picture ever turns, at full strength (rad): up or down, to the side, about the line of sight. */
  most: { pitch: 0.07, yaw: 0.05, roll: 0.08 },
  /** This share of it is the nod from the blow itself, the rest is trembling. */
  nod: 0.6,
  /** The nod swings this fast (rad/s) and dies away at this rate (1/s). */
  swing: 11,
  settles: 6,
  /** How long it takes until all is still, after the weakest and the strongest blow (s). */
  lasts: [0.35, 1.1],
  /** Trembling: it is there after this time (s), so that the nod comes first, and has two rates per axis (rad/s). */
  trembleAfter: 0.08,
  rates: { pitch: [57, 91], yaw: [49, 83], roll: [43, 71] },
  /** Field of view for which all this is meant (degrees): zoomed in, the picture turns less. */
  view: 62,
} as const;

const TIME_OF_PEAK = Math.atan2(SHAKE.swing, SHAKE.settles) / SHAKE.swing;
const PEAK = Math.exp(-SHAKE.settles * TIME_OF_PEAK) * Math.sin(SHAKE.swing * TIME_OF_PEAK);
const MEANT = Math.tan((SHAKE.view * Math.PI) / 360);

const push = new THREE.Vector3();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

const tremble = (age: number, [a, b]: readonly [number, number]): number =>
  0.6 * Math.sin(a * age) + 0.4 * Math.sin(b * age);

/**
 * Shakes the picture after a blow, for as long as the blow is strong, and by no more than `SHAKE.most`. It only counts one
 * blow at a time: the next one takes over when it is stronger than what is left of the last. In simulated time, so
 * it slows down with the game and stands still in the menu.
 */
export class CameraShake {
  /** The player's setting: 0 (off) … 1. */
  amount = 0.6;
  /** Blows felt so far (probe). */
  blows = 0;
  /** How far the last picture was turned (rad). */
  turned = 0;
  private force = 0;
  private since = 0;
  private lasts = 1;
  /** Which way the blow makes the head go, each −1 … 1. */
  private readonly nod = { pitch: 0, yaw: 0, roll: 0 };

  /** A blow of `force` (0 … 1) that pushes the viewer along (x, y, z) in the world, at `now` (simulated s). */
  jolt(force: number, x: number, y: number, z: number, camera: THREE.Camera, now: number): void {
    const strong = clamp(force, 0, 1);
    if (strong <= this.level(now)) return;
    this.blows++;
    this.force = strong;
    this.since = now;
    this.lasts = SHAKE.lasts[0] + (SHAKE.lasts[1] - SHAKE.lasts[0]) * strong;
    // The seat goes one way and the head stays behind: pushed back or up they nod, pushed to a side they tip over.
    push.set(x, y, z);
    if (push.lengthSq() > 0) push.normalize().applyQuaternion(turn.copy(camera.quaternion).invert());
    this.nod.pitch = clamp(-push.z - push.y, -1, 1);
    this.nod.yaw = push.x;
    this.nod.roll = push.x;
  }

  /** What is left of the last blow, 0 … 1. */
  level(now: number): number {
    return this.force * Math.max(0, 1 - Math.max(0, now - this.since) / this.lasts);
  }

  /** Turns the camera, which has just been placed for the picture at `now`. */
  apply(camera: THREE.PerspectiveCamera, now: number): void {
    const age = now - this.since;
    this.turned = 0;
    if (this.amount <= 0 || this.force === 0 || age <= 0 || age >= this.lasts) return;
    const left = 1 - age / this.lasts;
    const zoom = Math.min(1, Math.tan((camera.fov * Math.PI) / 360) / MEANT);
    const size = this.force * this.amount * zoom * left;
    const trembling = (1 - SHAKE.nod) * left * Math.min(1, age / SHAKE.trembleAfter);
    const swing = (Math.exp(-SHAKE.settles * age) * Math.sin(SHAKE.swing * age)) / PEAK;
    const of = (axis: 'pitch' | 'yaw' | 'roll'): number =>
      SHAKE.most[axis] *
      size *
      (SHAKE.nod * this.nod[axis] * swing + trembling * tremble(age, SHAKE.rates[axis]));
    euler.set(of('pitch'), of('yaw'), of('roll'));
    this.turned = Math.hypot(euler.x, euler.y, euler.z);
    camera.quaternion.multiply(turn.setFromEuler(euler));
  }
}
