import type * as THREE from 'three';
import { smoothstep } from '../../core/math';
import type { CameraCollision } from '../../rendering/camera/orbit-camera';
import type { CutView } from '../../missions/mission-runner';
import { cameraPose, frameShot, type CameraPose, type ShotPoint } from '../../missions/shot-camera';

export const CUT_CAMERA = {
  /** The camera keeps this clear of walls (m), and moves in front of one no closer than this share. */
  radius: 0.18,
  /** Take the other side of the pair when this side sees less than this share of the way, and that side more. */
  flipBelow: 0.92,
  /** Handheld sway (m) and its rates (1/s). */
  sway: 0.012,
  swayRate: 0.55,
} as const;

/** Position lookup of a shot's people (feet, facing, face height); false when they are not here. */
export type PointLookup = (id: string, out: { -readonly [K in keyof ShotPoint]: ShotPoint[K] }) => boolean;

/**
 * Puts the game camera on a cutscene's shots. The side of a two-person shot flips when a wall is in
 * the way, and a camera that would stand inside something moves in front of it. People are looked
 * up every frame, so the camera follows someone who turns or walks a step.
 */
export class CutsceneCamera {
  private serial = -1;
  private flip = false;
  private readonly pose: CameraPose = cameraPose();
  private readonly points = new Map<string, { -readonly [K in keyof ShotPoint]: ShotPoint[K] }>();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly collision: CameraCollision,
    private readonly lookup: PointLookup,
  ) {}

  /** Places the camera for this frame; false when there is no shot to show (it stays put). */
  update(cut: CutView): boolean {
    const shot = cut.shot;
    if (!shot) return false;
    const t = smoothstep(0, 1, cut.length > 0 ? Math.min(1, cut.time / cut.length) : 1);
    const p = this.pose;
    if (cut.serial !== this.serial) {
      this.serial = cut.serial;
      this.flip = false;
      if (!frameShot(shot.camera, this.point, false, t, p)) return false;
      const straight = this.clearance();
      if (straight < CUT_CAMERA.flipBelow && shot.camera.kind !== 'frame') {
        frameShot(shot.camera, this.point, true, t, p);
        this.flip = this.clearance() > straight;
      }
    }
    if (!frameShot(shot.camera, this.point, this.flip, t, p)) return false;
    const share = this.clearance();
    const s = CUT_CAMERA.sway;
    const time = cut.time * CUT_CAMERA.swayRate;
    const camera = this.camera;
    camera.position.set(
      p.lx + (p.ex - p.lx) * share + Math.sin(time * 1.7) * s,
      p.ly + (p.ey - p.ly) * share + Math.sin(time * 2.3 + 1) * s * 0.7,
      p.lz + (p.ez - p.lz) * share + Math.cos(time * 1.3) * s,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(p.lx, p.ly, p.lz);
    if (Math.abs(camera.fov - p.fov) > 0.01) {
      camera.fov = p.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    return true;
  }

  private readonly point = (id: string): ShotPoint | null => {
    let out = this.points.get(id);
    if (!out) {
      out = { x: 0, y: 0, z: 0, yaw: 0, face: 0 };
      this.points.set(id, out);
    }
    return this.lookup(id, out) ? out : null;
  };

  /** Share (0..1) of the way from what the shot looks at to its camera that is free of walls and cars. */
  private clearance(): number {
    const p = this.pose;
    const dx = p.ex - p.lx;
    const dy = p.ey - p.ly;
    const dz = p.ez - p.lz;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-3) return 1;
    const free = this.collision.sweep(p.lx, p.ly, p.lz, dx / d, dy / d, dz / d, CUT_CAMERA.radius, d);
    return Math.max(0.15, Math.min(1, free / d));
  }
}
