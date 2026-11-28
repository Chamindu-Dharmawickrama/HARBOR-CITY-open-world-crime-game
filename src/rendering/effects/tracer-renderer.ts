import * as THREE from 'three';

const VERTS_PER = 4;
const STRIDE = 8; // ax ay az bx by bz age life

/**
 * Bullet tracers: short bright streaks that fly from the muzzle to the hit point, drawn as
 * camera-facing ribbons rebuilt on the CPU each frame in one additive mesh (one draw call).
 * A fixed pool; the oldest tracer is reused when it is full.
 */
export class TracerRenderer {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array;
  private readonly positions: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geometry = new THREE.BufferGeometry();
  private count = 0;
  private cursor = 0;
  /** Streak length (m), width (m) and travel speed (m/s). */
  length = 3.2;
  width = 0.035;
  speed = 380;

  constructor(private readonly capacity: number) {
    this.data = new Float32Array(capacity * STRIDE);
    this.positions = new Float32Array(capacity * VERTS_PER * 3);
    this.alphas = new Float32Array(capacity * VERTS_PER);
    const index = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const v = i * 4;
      index.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      'aAlpha',
      new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage),
    );
    this.geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() { gl_FragColor = vec4(1.0, 0.82, 0.5, vAlpha); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.name = 'tracers';
  }

  get alive(): number {
    return this.count;
  }

  /** A tracer from a to b. */
  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    let i: number;
    if (this.count < this.capacity) i = this.count++;
    else {
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
    }
    const o = i * STRIDE;
    const d = this.data;
    d[o] = ax;
    d[o + 1] = ay;
    d[o + 2] = az;
    d[o + 3] = bx;
    d[o + 4] = by;
    d[o + 5] = bz;
    d[o + 6] = 0;
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    d[o + 7] = (len + this.length) / this.speed;
  }

  update(dt: number, camera: THREE.Camera): void {
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const d = this.data;
    let i = 0;
    while (i < this.count) {
      const o = i * STRIDE;
      d[o + 6] += dt;
      if (d[o + 6] >= d[o + 7]) {
        const last = --this.count;
        if (i !== last) d.copyWithin(o, last * STRIDE, last * STRIDE + STRIDE);
        continue;
      }
      i++;
    }
    const p = this.positions;
    for (let k = 0; k < this.count; k++) {
      const o = k * STRIDE;
      const ax = d[o];
      const ay = d[o + 1];
      const az = d[o + 2];
      let dx = d[o + 3] - ax;
      let dy = d[o + 4] - ay;
      let dz = d[o + 5] - az;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len;
      dy /= len;
      dz /= len;
      const travelled = d[o + 6] * this.speed;
      const head = Math.min(len, travelled);
      const tail = Math.max(0, Math.min(len, travelled - this.length));
      const hx = ax + dx * head;
      const hy = ay + dy * head;
      const hz = az + dz * head;
      const tx = ax + dx * tail;
      const ty = ay + dy * tail;
      const tz = az + dz * tail;
      // Side vector: perpendicular to the streak and the view direction.
      const vx = (hx + tx) / 2 - cx;
      const vy = (hy + ty) / 2 - cy;
      const vz = (hz + tz) / 2 - cz;
      let sx = dy * vz - dz * vy;
      let sy = dz * vx - dx * vz;
      let sz = dx * vy - dy * vx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      const w = this.width * (0.6 + 0.4 * Math.min(4, Math.hypot(vx, vy, vz) / 10));
      sx = (sx / sl) * w;
      sy = (sy / sl) * w;
      sz = (sz / sl) * w;
      const v = k * 12;
      p[v] = tx - sx;
      p[v + 1] = ty - sy;
      p[v + 2] = tz - sz;
      p[v + 3] = tx + sx;
      p[v + 4] = ty + sy;
      p[v + 5] = tz + sz;
      p[v + 6] = hx + sx;
      p[v + 7] = hy + sy;
      p[v + 8] = hz + sz;
      p[v + 9] = hx - sx;
      p[v + 10] = hy - sy;
      p[v + 11] = hz - sz;
      const a = 0.9 * (1 - d[o + 6] / d[o + 7]) + 0.1;
      this.alphas[k * 4] = 0;
      this.alphas[k * 4 + 1] = 0;
      this.alphas[k * 4 + 2] = a;
      this.alphas[k * 4 + 3] = a;
    }
    this.geometry.setDrawRange(0, this.count * 6);
    if (this.count > 0) {
      (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  clear(): void {
    this.count = 0;
    this.geometry.setDrawRange(0, 0);
  }
}
