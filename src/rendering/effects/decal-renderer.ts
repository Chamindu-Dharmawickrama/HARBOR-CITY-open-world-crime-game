import * as THREE from 'three';

export type DecalKind = 'bullet' | 'scorch';

const up = new THREE.Vector3(0, 0, 1);
const normal = new THREE.Vector3();
const quat = new THREE.Quaternion();
const spin = new THREE.Quaternion();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const colour = new THREE.Color();

/** A soft-edged dark disc with a ring (bullet hole / scorch), drawn in code (no image assets). */
function decalTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (x + 0.5) / n - 0.5;
      const dy = (y + 0.5) / n - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      const core = r < 0.28 ? 1 : 0;
      const ring = Math.max(0, 1 - Math.abs(r - 0.42) / 0.16) * 0.55;
      const soot = Math.max(0, 1 - r) ** 2 * 0.5;
      const a = Math.min(1, core + ring + soot);
      const o = (y * n + x) * 4;
      const shade = core ? 10 : 40;
      data[o] = shade;
      data[o + 1] = shade;
      data[o + 2] = shade;
      data[o + 3] = Math.round(a * 255);
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.needsUpdate = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  return t;
}

/**
 * Surface-aligned decals (bullet holes, blast scorches) as one instanced quad mesh in a ring
 * buffer: the oldest decal is overwritten when the pool is full. Static surfaces only.
 */
export class DecalRenderer {
  readonly mesh: THREE.InstancedMesh;
  private cursor = 0;
  private used = 0;

  constructor(readonly capacity: number) {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({
      map: decalTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: true,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'decals';
    this.mesh.renderOrder = 1;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  get count(): number {
    return this.used;
  }

  /** A decal at a surface point with the given normal; `angle` spins it for variety. */
  add(
    kind: DecalKind,
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    angle: number,
  ): void {
    normal.set(nx, ny, nz).normalize();
    quat.setFromUnitVectors(up, normal);
    spin.setFromAxisAngle(up, angle);
    quat.multiply(spin);
    position.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
    const size = kind === 'bullet' ? 0.11 : 2.6;
    scale.set(size, size, 1);
    matrix.compose(position, quat, scale);
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.used = Math.min(this.capacity, this.used + 1);
    this.mesh.setMatrixAt(i, matrix);
    colour.setScalar(kind === 'bullet' ? 1 : 0.7);
    this.mesh.setColorAt(i, colour);
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.cursor = 0;
    this.used = 0;
    this.mesh.count = 0;
  }
}
