import { clamp, smoothstep, wrapAngle } from '../../core/math';
import type { Rng } from '../../core/rng';
import type { Clip, ClipLibrary } from '../anim/clip';
import { blendPoses, Pose } from '../anim/pose';
import type { LyingBody } from '../ragdoll/lying-body';
import { BONE_INDEX } from '../rig/skeleton-def';

const WOUNDED = {
  /** From the way they fell to the way they lie (s), and from one way to another. */
  settle: 1.6,
  change: 0.6,
  /** Dragging themselves away: that far (m), turning at this rate (rad/s); room is looked for every so often (m). */
  crawl: [1.5, 4.5],
  turn: 0.35,
  look: 0.1,
  /** They only turn toward a way that lies ahead of them (rad). */
  ahead: 1.6,
  /** They call for help in this part of a lying clip; without one every so often (s). */
  calls: [0.08, 0.4],
  every: 8,
} as const;

type Figure = 'lieHurt' | 'frontHurt' | 'crawl';

const up = { x: 0, y: 0, z: 0 };
const front = { x: 0, y: 0, z: 0 };
const shown = new Pose();

/**
 * Somebody hurt so badly that they cannot get up. They come to rest on their back or on their front; from there
 * whoever has a hurt leg drags themselves out of the way for a few metres; then they lie there, and now and then
 * raise an arm and call for help. It all happens in the pose and at the place of `LyingBody`.
 */
export class Wounded {
  /** They call for help right now. */
  calling = false;
  crawling = false;
  private readonly from = new Pose();
  private fade = 1;
  private fadeTime = 1;
  private clip: Clip | null = null;
  private time = 0;
  /** Still to crawl (m), toward this heading, and until the next look ahead. */
  private left = 0;
  /** The leg that is hurt: which way round they lie. */
  private side: 'L' | 'R' = 'L';
  private toward = 0;
  private untilLook = 0;

  constructor(
    private readonly lying: LyingBody,
    private readonly clips: ClipLibrary,
    private readonly scale: number,
    private readonly rng: Rng,
  ) {}

  /**
   * They came to lie. With a hurt leg (`limp`: 1 = the left one, −1 = the right one) those on their front try to get away
   * along (dx, dz).
   */
  begin(limp: number, dx: number, dz: number): void {
    const { lying, rng } = this;
    this.side = limp > 0 || (limp === 0 && rng.chance(0.5)) ? 'L' : 'R';
    this.calling = this.crawling = false;
    this.clip = null;
    this.time = rng.next() * 3;
    const hips = lying.pose.quat('hips');
    axisY(hips, up);
    axisZ(hips, front);
    // Draped over something, on a slope or in a corner they stay as they fell.
    if (!lying.level || Math.abs(up.y) > 0.75) return this.lie(null);
    const onBack = front.y > 0;
    const yaw = lying.root.yaw + Math.atan2(up.x, up.z) + (onBack ? Math.PI : 0);
    if (!lying.stretches(yaw)) return this.lie(null);
    lying.face(yaw);
    if (onBack) return this.lie('lieHurt');
    this.lie('frontHurt');
    if (limp === 0) return;
    const way = wrapAngle(Math.atan2(dx, dz) - yaw);
    this.toward = Math.abs(way) < WOUNDED.ahead ? yaw + way : yaw;
    this.left = rng.range(WOUNDED.crawl[0], WOUNDED.crawl[1]);
    this.untilLook = 0;
    this.crawling = true;
    this.change('crawl', WOUNDED.settle);
  }

  step(dt: number): void {
    this.time += dt;
    this.fade = Math.min(1, this.fade + dt / this.fadeTime);
    const { clip } = this;
    if (this.crawling && clip) {
      if (this.fade >= 1) this.drag(clip.speed * this.scale * dt, dt);
      return;
    }
    const at = clip ? clip.normalized(this.time) : (this.time / WOUNDED.every) % 1;
    this.calling = at > WOUNDED.calls[0] && at < WOUNDED.calls[1];
  }

  /** Writes the way they lie right now into `lying.pose`. */
  draw(): void {
    const { pose } = this.lying;
    if (this.clip) {
      this.clip.sample(this.time, shown);
      for (let k = 0; k < 3; k++) shown.hips[k] *= this.scale;
      blendPoses(this.from, shown, smoothstep(0, 1, this.fade), pose);
      return;
    }
    // As they fell, but breathing, and the head moves a little.
    const k = smoothstep(0, 1, this.fade);
    pose.copy(this.from);
    pose.addEuler(BONE_INDEX.chest, -1.6 * k * Math.sin(this.time * 2.1), 0, 0);
    pose.addEuler(BONE_INDEX.head, 0, 9 * k * Math.sin(this.time * 0.7), 0);
  }

  private lie(clip: Figure | null): void {
    this.from.copy(this.lying.pose);
    this.fade = 0;
    this.fadeTime = WOUNDED.settle;
    this.clip = clip ? this.clips[`${clip}${this.side}`] : null;
  }

  private change(clip: Figure, seconds: number): void {
    this.from.copy(this.lying.pose);
    this.clip = this.clips[`${clip}${this.side}`];
    this.time = 0;
    this.fade = 0;
    this.fadeTime = seconds;
  }

  private drag(way: number, dt: number): void {
    const { lying } = this;
    const { root } = lying;
    this.untilLook -= way;
    this.left -= way;
    if (this.untilLook <= 0) {
      this.untilLook = WOUNDED.look;
      if (!lying.freeAhead()) this.left = 0;
    }
    if (this.left <= 0) {
      this.crawling = false;
      this.change('frontHurt', WOUNDED.change);
      return;
    }
    const turn = WOUNDED.turn * dt;
    root.yaw += clamp(wrapAngle(this.toward - root.yaw), -turn, turn);
    lying.shift(Math.sin(root.yaw) * way, Math.cos(root.yaw) * way);
  }
}

type Quat = readonly [number, number, number, number];

/** Where the body's up (toward the head) and its front point. */
function axisY([x, y, z, w]: Quat, out: { x: number; y: number; z: number }): void {
  out.x = 2 * (x * y - w * z);
  out.y = 1 - 2 * (x * x + z * z);
  out.z = 2 * (y * z + w * x);
}
function axisZ([x, y, z, w]: Quat, out: { x: number; y: number; z: number }): void {
  out.x = 2 * (x * z + w * y);
  out.y = 2 * (y * z - w * x);
  out.z = 1 - 2 * (x * x + y * y);
}
