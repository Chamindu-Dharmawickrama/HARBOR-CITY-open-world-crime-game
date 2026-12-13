import * as THREE from 'three';

const STRIDE = 10; // x y z vx vy vz floor age spin angle
const matrix = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const axis = new THREE.Vector3(1, 0.3, 0.2).normalize();
const one = new THREE.Vector3(1, 1, 1);
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Ejected shell casings: small brass cylinders with simple particle physics (gravity, a bounce
 * and a skid on the floor height they were fired over), pooled in one instanced mesh.
 */
export class CasingRenderer {
  readonly mesh: THREE.InstancedMesh;
  private readonly data: Float32Array;
  private count = 0;
  private cursor = 0;
  /** Seconds a casing lies on the ground before it disappears. */
  lifetime = 4;

  constructor(
    private readonly capacity: number,
    colour: number,
  ) {
    this.data = new Float32Array(capacity * STRIDE);
    const geometry = new THREE.CylinderGeometry(0.0055, 0.0055, 0.022, 6).rotateZ(Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({
      name: 'casing',
      color: colour,
      metalness: 0.8,
      roughness: 0.35,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'casings';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  get alive(): number {
    return this.count;
  }

  add(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    floorY: number,
    spin: number,
  ): void {
    let i: number;
    if (this.count < this.capacity) i = this.count++;
    else {
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
    }
    const d = this.data;
    const o = i * STRIDE;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = floorY;
    d[o + 7] = 0;
    d[o + 8] = spin;
    d[o + 9] = 0;
  }

  update(dt: number): void {
    const d = this.data;
    let i = 0;
    while (i < this.count) {
      const o = i * STRIDE;
      d[o + 7] += dt;
      if (d[o + 7] > this.lifetime) {
        const last = --this.count;
        if (i !== last) d.copyWithin(o, last * STRIDE, last * STRIDE + STRIDE);
        continue;
      }
      d[o + 4] -= 9.81 * dt;
      d[o] += d[o + 3] * dt;
      d[o + 1] += d[o + 4] * dt;
      d[o + 2] += d[o + 5] * dt;
      const floor = d[o + 6] + 0.006;
      if (d[o + 1] < floor) {
        d[o + 1] = floor;
        if (d[o + 4] < -0.6) {
          d[o + 4] = -d[o + 4] * 0.35;
          d[o + 3] *= 0.6;
          d[o + 5] *= 0.6;
          d[o + 8] *= 0.5;
        } else {
          d[o + 4] = 0;
          d[o + 3] *= Math.max(0, 1 - dt * 8);
          d[o + 5] *= Math.max(0, 1 - dt * 8);
          d[o + 8] *= Math.max(0, 1 - dt * 6);
        }
      }
      d[o + 9] += d[o + 8] * dt;
      pos.set(d[o], d[o + 1], d[o + 2]);
      quat.setFromAxisAngle(axis, d[o + 9]);
      matrix.compose(pos, quat, one);
      this.mesh.setMatrixAt(i, matrix);
      i++;
    }
    for (let k = this.count; k < this.mesh.count; k++) this.mesh.setMatrixAt(k, hidden);
    this.mesh.count = this.count;
    if (this.count > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    this.count = 0;
    this.mesh.count = 0;
  }
}
