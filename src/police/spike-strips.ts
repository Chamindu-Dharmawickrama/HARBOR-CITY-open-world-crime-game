import * as THREE from 'three';
import type { RaycastVehicle } from '../vehicles/sim/raycast-vehicle';

/** A spike strip lying across the road. */
export interface SpikeStrip {
  readonly id: number;
  /** Centre on the road surface. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit direction along the strip (across the road). */
  readonly ax: number;
  readonly az: number;
  readonly halfLength: number;
  /** Half its depth along the direction of travel (m). */
  readonly halfWidth: number;
  /** Tyres it has burst. */
  bursts: number;
  /** Seconds since it was laid. */
  age: number;
}

/** Is (x, y, z) — a wheel centre — on the strip? */
export function overStrip(s: SpikeStrip, x: number, y: number, z: number, wheelRadius: number): boolean {
  const dx = x - s.x;
  const dz = z - s.z;
  const along = dx * s.ax + dz * s.az;
  const across = -dx * s.az + dz * s.ax;
  if (Math.abs(along) > s.halfLength || Math.abs(across) > s.halfWidth + wheelRadius * 0.5) return false;
  return Math.abs(y - wheelRadius - s.y) < 0.9;
}

const centre = { x: 0, y: 0, z: 0 };

/** World position of wheel `i`'s centre (from the body pose and the suspension state). */
export function wheelCentre(sim: RaycastVehicle, i: number, out: { x: number; y: number; z: number }): void {
  const w = sim.wheels[i];
  const t = sim.body.translation();
  const q = sim.body.rotation();
  const x = w.hx;
  const y = w.hy - w.suspensionLength;
  const z = w.hz;
  const tx = 2 * (q.y * z - q.z * y);
  const ty = 2 * (q.z * x - q.x * z);
  const tz = 2 * (q.x * y - q.y * x);
  out.x = t.x + x + q.w * tx + (q.y * tz - q.z * ty);
  out.y = t.y + y + q.w * ty + (q.z * tx - q.x * tz);
  out.z = t.z + z + q.w * tz + (q.x * ty - q.y * tx);
}

/**
 * Spike strips: a wheel rolling over one goes flat (lower grip and radius in the vehicle sim).
 * Strips are drawn as one mesh each (there are only ever a few).
 */
export class SpikeStrips {
  readonly strips: SpikeStrip[] = [];
  private readonly meshes = new Map<SpikeStrip, THREE.Mesh>();
  private readonly material: THREE.MeshStandardMaterial;
  private nextId = 1;
  totalBursts = 0;

  constructor(private readonly scene: THREE.Scene | null) {
    this.material = new THREE.MeshStandardMaterial({
      name: 'spikeStrip',
      vertexColors: true,
      roughness: 0.6,
      metalness: 0.4,
    });
  }

  /** Lays a strip of `length` m centred at (x, y, z), running along (ax, az). */
  add(x: number, y: number, z: number, ax: number, az: number, length: number): SpikeStrip {
    const len = Math.hypot(ax, az) || 1;
    const s: SpikeStrip = {
      id: this.nextId++,
      x,
      y,
      z,
      ax: ax / len,
      az: az / len,
      halfLength: length / 2,
      halfWidth: 0.32,
      bursts: 0,
      age: 0,
    };
    this.strips.push(s);
    if (this.scene) {
      const mesh = new THREE.Mesh(stripGeometry(length), this.material);
      mesh.position.set(x, y + 0.02, z);
      mesh.rotation.y = Math.atan2(s.ax, s.az) - Math.PI / 2;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.meshes.set(s, mesh);
    }
    return s;
  }

  remove(s: SpikeStrip): void {
    const i = this.strips.indexOf(s);
    if (i < 0) return;
    this.strips.splice(i, 1);
    const mesh = this.meshes.get(s);
    if (mesh) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      this.meshes.delete(s);
    }
  }

  clear(): void {
    for (const s of [...this.strips]) this.remove(s);
  }

  /**
   * Checks one vehicle's wheels against every strip; flattens those on one and writes their
   * indices into `burst`. Returns how many burst this call.
   */
  check(sim: RaycastVehicle, burst: number[]): number {
    burst.length = 0;
    if (this.strips.length === 0) return 0;
    const t = sim.body.translation();
    let n = 0;
    for (const s of this.strips) {
      if ((t.x - s.x) ** 2 + (t.z - s.z) ** 2 > (s.halfLength + 6) ** 2) continue;
      for (let i = 0; i < sim.wheels.length; i++) {
        const w = sim.wheels[i];
        if (w.flat || w.detached) continue;
        wheelCentre(sim, i, centre);
        if (!overStrip(s, centre.x, centre.y, centre.z, sim.def.wheelRadius)) continue;
        w.flat = true;
        s.bursts++;
        this.totalBursts++;
        n++;
        burst.push(i);
      }
    }
    return n;
  }

  step(dt: number): void {
    for (const s of this.strips) s.age += dt;
  }
}

/** A folding steel strip with rows of dark spikes and yellow ends (built along +X). */
function stripGeometry(length: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const colour = (g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
    const c = new THREE.Color(hex);
    const n = g.getAttribute('position').count;
    const data = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      data[i * 3] = c.r;
      data[i * 3 + 1] = c.g;
      data[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(data, 3));
    return g;
  };
  const segments = Math.max(4, Math.round(length / 0.5));
  const seg = length / segments;
  for (let i = 0; i < segments; i++) {
    const g = new THREE.BoxGeometry(seg * 0.92, 0.04, 0.5).toNonIndexed();
    g.translate(-length / 2 + seg * (i + 0.5), 0.02, 0);
    parts.push(colour(g, i === 0 || i === segments - 1 ? 0xd8b23a : 0x3b3f45));
    for (const zz of [-0.15, 0.15]) {
      const spike = new THREE.ConeGeometry(0.035, 0.09, 4).toNonIndexed();
      spike.translate(-length / 2 + seg * (i + 0.5), 0.085, zz);
      parts.push(colour(spike, 0x9ea4ab));
    }
  }
  const merged = mergeNonIndexed(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function mergeNonIndexed(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let count = 0;
  for (const p of parts) count += p.getAttribute('position').count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let o = 0;
  for (const p of parts) {
    const n = p.getAttribute('position').count;
    pos.set(p.getAttribute('position').array, o * 3);
    nor.set(p.getAttribute('normal').array, o * 3);
    col.set(p.getAttribute('color').array, o * 3);
    o += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
