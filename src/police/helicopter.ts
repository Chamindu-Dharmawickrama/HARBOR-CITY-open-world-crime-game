import * as THREE from 'three';
import { clamp, dampAngle, lerp, wrapAngle } from '../core/math';

export const HELI = {
  maxSpeed: 32,
  accel: 7,
  /** Orbit around the point of interest: radius (m) and ground speed while orbiting (m/s). */
  orbitRadius: 38,
  orbitSpeed: 11,
  /** Height above the ground and clearance above the rooftops around it (m). */
  altitude: 42,
  roofClearance: 22,
  climbRate: 9,
  /** Searchlight: how fast the beam's spot moves over the ground (m/s) and its cone half-angle. */
  beamSpeed: 30,
  beamAngle: 0.16,
  /** How far it sees the player (m) by day, and at night outside the beam. */
  sightRange: 190,
  nightSight: 75,
} as const;

/** Rooftop / terrain heights for flying over the city. */
export interface Skyline {
  ceilingAt(x: number, z: number): number;
  groundAt(x: number, z: number): number;
}

/**
 * A police helicopter (AI only, no physics body): flies to and orbits the point of interest
 * above the rooftops, and points a searchlight that sweeps the search area or locks onto the
 * player while it can see them.
 */
export class HeliFlight {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  yaw = 0;
  /** Bank and pitch for the view (rad). */
  bank = 0;
  pitch = 0;
  /** Where the beam hits the ground, and whether it is locked on the player. */
  readonly beam = new THREE.Vector3();
  /** The same before the last step: the picture shows it in between. */
  readonly was = { pos: new THREE.Vector3(), beam: new THREE.Vector3(), yaw: 0, bank: 0, pitch: 0 };
  tracking = false;
  private orbit: number;
  private sweep = 0;
  private altitude: number;

  constructor(x: number, y: number, z: number, orbitPhase: number) {
    this.pos.set(x, y, z);
    this.beam.set(x, 0, z);
    this.orbit = orbitPhase;
    this.altitude = y;
    this.remember();
  }

  /** At the beginning of each step. */
  remember(): void {
    const { was } = this;
    was.pos.copy(this.pos);
    was.beam.copy(this.beam);
    was.yaw = this.yaw;
    was.bank = this.bank;
    was.pitch = this.pitch;
  }

  /**
   * One step: orbit `(gx, gz)`. The beam follows `(bx, by, bz)` when `track` (the player in sight),
   * otherwise sweeps a circle of `searchRadius` around (gx, gz).
   */
  step(
    dt: number,
    sky: Skyline,
    gx: number,
    gz: number,
    track: boolean,
    bx: number,
    by: number,
    bz: number,
    searchRadius: number,
  ): void {
    this.remember();
    // Goal on the orbit ring around the point of interest.
    this.orbit += (HELI.orbitSpeed / HELI.orbitRadius) * dt;
    const ox = gx + Math.cos(this.orbit) * HELI.orbitRadius;
    const oz = gz + Math.sin(this.orbit) * HELI.orbitRadius;
    const dx = ox - this.pos.x;
    const dz = oz - this.pos.z;
    const d = Math.hypot(dx, dz);
    // Arrive: speed that can still stop at the goal, plus the orbit speed.
    const want = Math.min(HELI.maxSpeed, Math.sqrt(2 * HELI.accel * d) + HELI.orbitSpeed * 0.5);
    const wx = d > 0.01 ? (dx / d) * want : 0;
    const wz = d > 0.01 ? (dz / d) * want : 0;
    const ax = clamp((wx - this.vel.x) / Math.max(dt, 1e-3), -HELI.accel, HELI.accel);
    const az = clamp((wz - this.vel.z) / Math.max(dt, 1e-3), -HELI.accel, HELI.accel);
    this.vel.x += ax * dt;
    this.vel.z += az * dt;
    // Height: over the roofs around here and a little ahead.
    const lookX = this.pos.x + this.vel.x * 2;
    const lookZ = this.pos.z + this.vel.z * 2;
    const ceiling = Math.max(sky.ceilingAt(this.pos.x, this.pos.z), sky.ceilingAt(lookX, lookZ));
    const target = Math.max(
      sky.groundAt(this.pos.x, this.pos.z) + HELI.altitude,
      ceiling + HELI.roofClearance,
    );
    this.altitude += clamp(target - this.altitude, -HELI.climbRate * dt, HELI.climbRate * dt * 1.5);
    this.vel.y = (this.altitude - this.pos.y) / Math.max(dt, 1e-3);
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y = this.altitude;
    // Face the point of interest when slow, the direction of travel when fast.
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const faceTravel = Math.atan2(this.vel.x, this.vel.z);
    const faceGoal = Math.atan2(gx - this.pos.x, gz - this.pos.z);
    const k = clamp((speed - 8) / 14, 0, 1);
    const face = faceGoal + wrapAngle(faceTravel - faceGoal) * k;
    this.yaw = dampAngle(this.yaw, face, 1.6, dt);
    // Lean into acceleration.
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    this.pitch += (clamp((ax * fx + az * fz) / HELI.accel, -1, 1) * 0.22 - this.pitch) * Math.min(1, dt * 3);
    this.bank += (clamp((ax * fz - az * fx) / HELI.accel, -1, 1) * 0.28 - this.bank) * Math.min(1, dt * 3);
    // Searchlight.
    let tx: number;
    let ty: number;
    let tz: number;
    this.tracking = track;
    if (track) {
      tx = bx;
      ty = by;
      tz = bz;
    } else {
      this.sweep += dt * 0.45;
      const r = searchRadius * (0.4 + 0.32 * Math.sin(this.sweep * 0.37));
      tx = gx + Math.cos(this.sweep) * r;
      tz = gz + Math.sin(this.sweep * 1.3) * r;
      ty = sky.groundAt(tx, tz);
    }
    const ex = tx - this.beam.x;
    const ey = ty - this.beam.y;
    const ez = tz - this.beam.z;
    const e = Math.hypot(ex, ey, ez);
    const stepLen = Math.min(e, (track ? HELI.beamSpeed * 1.6 : HELI.beamSpeed) * dt);
    if (e > 1e-6) {
      this.beam.x += (ex / e) * stepLen;
      this.beam.y += (ey / e) * stepLen;
      this.beam.z += (ez / e) * stepLen;
    }
  }

  /** Angle (rad) between the beam and the direction to (x, y, z). */
  beamError(x: number, y: number, z: number): number {
    const ax = this.beam.x - this.pos.x;
    const ay = this.beam.y - this.pos.y;
    const az = this.beam.z - this.pos.z;
    const bx = x - this.pos.x;
    const by = y - this.pos.y;
    const bz = z - this.pos.z;
    const dot = ax * bx + ay * by + az * bz;
    const len = Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz) || 1;
    return Math.acos(clamp(dot / len, -1, 1));
  }

  /** The point is inside the lit cone. */
  inBeam(x: number, y: number, z: number): boolean {
    return this.beamError(x, y, z) < HELI.beamAngle * 1.3;
  }
}

/** Shared look of every police helicopter: body, tail, skids, two rotors, beam cone. */
export class HeliView {
  readonly root = new THREE.Group();
  readonly cone: THREE.Mesh;
  /** Where the beam is seen to hit the ground. */
  readonly spot = new THREE.Vector3();
  private readonly rotor: THREE.Object3D;
  private readonly tailRotor: THREE.Object3D;
  private readonly body = new THREE.Group();
  private spin = 0;

  constructor(materials: HeliMaterials) {
    const { paint, dark, glass, beam } = materials;
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      this.body.add(mesh);
      return mesh;
    };
    add(new THREE.BoxGeometry(1.7, 1.6, 3.6), paint, 0, 1.4, 0.3);
    add(new THREE.BoxGeometry(1.5, 1.0, 1.2), glass, 0, 1.6, 2.4);
    add(new THREE.BoxGeometry(0.45, 0.5, 5), paint, 0, 1.7, -3.5);
    add(new THREE.BoxGeometry(0.12, 1.3, 0.8), dark, 0, 2.3, -5.8);
    for (const side of [-1, 1]) add(new THREE.BoxGeometry(0.1, 0.1, 3.4), dark, side * 0.95, 0.15, 0.3);
    add(new THREE.CylinderGeometry(0.12, 0.12, 0.6), dark, 0, 2.45, 0.3);
    this.rotor = new THREE.Group();
    this.rotor.position.set(0, 2.8, 0.3);
    for (const a of [0, Math.PI / 2]) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.05, 0.28), dark);
      blade.rotation.y = a;
      this.rotor.add(blade);
    }
    this.body.add(this.rotor);
    this.tailRotor = new THREE.Group();
    this.tailRotor.position.set(0.3, 2.1, -5.8);
    const tb = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.6, 0.16), dark);
    this.tailRotor.add(tb);
    this.body.add(this.tailRotor);
    this.root.add(this.body);
    // The beam: a cone from the nose, scaled to reach the ground.
    const coneGeo = new THREE.ConeGeometry(1, 1, 24, 1, true);
    coneGeo.translate(0, -0.5, 0);
    coneGeo.rotateX(-Math.PI / 2);
    this.cone = new THREE.Mesh(coneGeo, beam);
    this.cone.frustumCulled = false;
    this.cone.renderOrder = 5;
  }

  /** Per frame, `alpha` of the way between the last two steps. */
  update(f: HeliFlight, alpha: number, frameSeconds: number): void {
    const { was } = f;
    const pos = this.root.position.lerpVectors(was.pos, f.pos, alpha);
    const yaw = was.yaw + wrapAngle(f.yaw - was.yaw) * alpha;
    const spot = this.spot.lerpVectors(was.beam, f.beam, alpha);
    this.root.rotation.set(0, 0, 0);
    this.body.rotation.set(lerp(was.pitch, f.pitch, alpha), yaw, -lerp(was.bank, f.bank, alpha), 'YXZ');
    this.spin += frameSeconds * 38;
    this.rotor.rotation.y = this.spin;
    this.tailRotor.rotation.x = this.spin * 1.6;
    // Beam from just under the nose to the spot.
    const cone = this.cone;
    cone.position.set(pos.x + Math.sin(yaw) * 2.2, pos.y + 0.6, pos.z + Math.cos(yaw) * 2.2);
    const dx = spot.x - cone.position.x;
    const dy = spot.y - cone.position.y;
    const dz = spot.z - cone.position.z;
    const len = Math.hypot(dx, dy, dz);
    const radius = Math.tan(HELI.beamAngle) * len;
    cone.scale.set(radius, radius, len);
    cone.lookAt(spot);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.cone.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose();
    });
    this.cone.geometry.dispose();
  }
}

export interface HeliMaterials {
  paint: THREE.Material;
  dark: THREE.Material;
  glass: THREE.Material;
  beam: THREE.Material;
}

export function createHeliMaterials(): HeliMaterials {
  return {
    paint: new THREE.MeshStandardMaterial({
      name: 'heliPaint',
      color: 0x1c2c4f,
      roughness: 0.45,
      metalness: 0.3,
    }),
    dark: new THREE.MeshStandardMaterial({
      name: 'heliDark',
      color: 0x15171b,
      roughness: 0.7,
      metalness: 0.2,
    }),
    glass: new THREE.MeshStandardMaterial({
      name: 'heliGlass',
      color: 0x223040,
      roughness: 0.1,
      metalness: 0.6,
    }),
    beam: new THREE.MeshBasicMaterial({
      color: 0xfff3d6,
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    }),
  };
}
