import * as THREE from 'three';
import type { Rng } from '../../core/rng';

export const RAIN = {
  /** Half width of the box of drops around the camera, and its height (m). */
  box: 12,
  height: 14,
  /** Fall speed (m/s) and streak length in seconds of travel. */
  fall: 10,
  streak: 0.06,
  /** Ground splashes: spawn radius around the camera (m), lifetime (s), pool size, ray budget per frame. */
  splashRadius: 14,
  splashLife: 0.32,
  splashes: 96,
  splashRays: 6,
} as const;

const STREAK_VERTEX = /* glsl */ `
attribute vec4 aDrop;
attribute vec2 aCorner;
uniform vec3 uCamera;
uniform float uTime;
uniform float uAmount;
uniform vec2 uWind;
uniform float uBox;
uniform float uHeight;
uniform float uFall;
uniform float uStreak;
varying float vAlong;
varying float vAcross;
varying float vFade;
void main() {
  if (aDrop.w > uAmount) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float fall = uFall * (0.85 + 0.3 * aDrop.w);
  vec3 vel = vec3(uWind.x, -fall, uWind.y);
  // Free-falling position, wrapped into a box that follows the camera.
  vec3 p0 = vec3(aDrop.x * 2.0 * uBox, aDrop.z * uHeight, aDrop.y * 2.0 * uBox) + vel * uTime;
  vec3 box = vec3(2.0 * uBox, uHeight, 2.0 * uBox);
  vec3 centre = uCamera + vec3(0.0, uHeight * 0.15, 0.0);
  vec3 p = centre + (fract((p0 - centre) / box + 0.5) - 0.5) * box;
  vec3 tail = p - vel * uStreak;
  vec3 pos = mix(p, tail, aCorner.y);
  // Widened along the camera's right axis (streaks are near vertical). A side vector from
  // cross(velocity, view direction) came out degenerate on ANGLE/D3D11.
  vec3 side = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * 0.006;
  pos += side * aCorner.x * 2.0;
  vAlong = aCorner.y;
  vAcross = aCorner.x;
  float d = length(p - uCamera);
  vFade = (1.0 - smoothstep(uBox * 0.6, uBox, d)) * smoothstep(1.5, 4.0, d);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`;

const STREAK_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlong;
varying float vAcross;
varying float vFade;
void main() {
  float a = (1.0 - abs(vAcross) * 2.0) * (1.0 - vAlong * 0.6) * vFade * uOpacity;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const SPLASH_VERTEX = /* glsl */ `
attribute float aAge;
varying vec2 vUv;
varying float vAge;
void main() {
  vUv = uv * 2.0 - 1.0;
  vAge = aAge;
  vec4 p = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * p;
}`;

const SPLASH_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
varying float vAge;
void main() {
  float r = length(vUv);
  float ring = 1.0 - smoothstep(0.0, 0.18, abs(r - (0.3 + 0.7 * vAge)));
  float a = ring * (1.0 - vAge) * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

/** Ground height under a point, or null (no ground / water / nothing streamed). */
export type GroundAt = (x: number, y: number, z: number) => number | null;

/**
 * Rain: streaks in a box that wraps around the camera (one draw, positions computed in the vertex
 * shader from a seed and the time, tilted by the wind, thinned by the rain intensity), and
 * expanding splash rings where rays from above find the ground near the camera. Drops do not
 * know about roofs: they fall under bridges and awnings too.
 */
export class Rain {
  readonly streaks: THREE.Mesh;
  readonly splashes: THREE.InstancedMesh;
  private readonly streakMaterial: THREE.ShaderMaterial;
  private readonly splashMaterial: THREE.ShaderMaterial;
  private readonly ages: Float32Array;
  private readonly ageAttr: THREE.InstancedBufferAttribute;
  private readonly alive: Uint8Array;
  private readonly matrix = new THREE.Matrix4();
  private time = 0;
  private spawnDebt = 0;
  private next = 0;

  constructor(
    drops: number,
    private readonly rng: Rng,
    private readonly groundAt: GroundAt,
  ) {
    const corners = [-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 1];
    const seed = new Float32Array(drops * 16);
    const corner = new Float32Array(drops * 8);
    const index = new Uint32Array(drops * 6);
    for (let i = 0; i < drops; i++) {
      const x = rng.next();
      const z = rng.next();
      const y = rng.next();
      // Visibility rank: drop i shows once the rain is heavier than this.
      const rank = (i + 0.5) / drops;
      for (let k = 0; k < 4; k++) {
        seed.set([x, z, y, rank], (i * 4 + k) * 4);
        corner.set([corners[k * 2], corners[k * 2 + 1]], (i * 4 + k) * 2);
      }
      index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(drops * 12), 3));
    geometry.setAttribute('aDrop', new THREE.BufferAttribute(seed, 4));
    geometry.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.streakMaterial = new THREE.ShaderMaterial({
      vertexShader: STREAK_VERTEX,
      fragmentShader: STREAK_FRAGMENT,
      uniforms: {
        uCamera: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uAmount: { value: 0 },
        uWind: { value: new THREE.Vector2() },
        uBox: { value: RAIN.box },
        uHeight: { value: RAIN.height },
        uFall: { value: RAIN.fall },
        uStreak: { value: RAIN.streak },
        uColor: { value: new THREE.Color(0.7, 0.75, 0.8) },
        uOpacity: { value: 0.3 },
      },
      transparent: true,
      depthWrite: false,
    });
    this.streaks = new THREE.Mesh(geometry, this.streakMaterial);
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 10;
    this.streaks.visible = false;
    this.streaks.name = 'rain';

    const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.ages = new Float32Array(RAIN.splashes);
    this.alive = new Uint8Array(RAIN.splashes);
    this.ageAttr = new THREE.InstancedBufferAttribute(this.ages, 1);
    this.ageAttr.setUsage(THREE.DynamicDrawUsage);
    quad.setAttribute('aAge', this.ageAttr);
    this.splashMaterial = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERTEX,
      fragmentShader: SPLASH_FRAGMENT,
      uniforms: {
        uColor: { value: new THREE.Color(0.8, 0.85, 0.9) },
        uOpacity: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.splashes = new THREE.InstancedMesh(quad, this.splashMaterial, RAIN.splashes);
    this.splashes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splashes.frustumCulled = false;
    this.splashes.count = 0;
    this.splashes.name = 'rainSplashes';
  }

  /** State for probes. */
  describe(): { streaks: boolean; amount: number; splashes: number; parent: boolean } {
    return {
      streaks: this.streaks.visible,
      amount: this.streakMaterial.uniforms['uAmount'].value as number,
      splashes: this.splashes.count,
      parent: this.streaks.parent !== null,
    };
  }

  /** Per frame: intensity 0..1, wind (m/s, world xz), light colour on the drops, camera. */
  update(
    dt: number,
    amount: number,
    windX: number,
    windZ: number,
    light: THREE.Color,
    camera: THREE.Vector3,
  ): void {
    this.time += dt;
    const on = amount > 0.01;
    this.streaks.visible = on;
    const u = this.streakMaterial.uniforms as Record<string, THREE.IUniform>;
    u['uTime'].value = this.time % 1000;
    u['uAmount'].value = amount;
    (u['uWind'].value as THREE.Vector2).set(windX * 0.6, windZ * 0.6);
    (u['uCamera'].value as THREE.Vector3).copy(camera);
    (u['uColor'].value as THREE.Color).copy(light);
    (this.splashMaterial.uniforms['uColor'].value as THREE.Color).copy(light);
    this.updateSplashes(dt, on ? amount : 0, camera);
  }

  private updateSplashes(dt: number, amount: number, camera: THREE.Vector3): void {
    let count = 0;
    for (let i = 0; i < RAIN.splashes; i++) {
      if (!this.alive[i]) continue;
      this.ages[i] += dt / RAIN.splashLife;
      if (this.ages[i] >= 1) this.alive[i] = 0;
    }
    this.spawnDebt = Math.min(RAIN.splashRays, this.spawnDebt + amount * 120 * dt);
    while (this.spawnDebt >= 1) {
      this.spawnDebt -= 1;
      const a = this.rng.range(0, Math.PI * 2);
      const r = Math.sqrt(this.rng.next()) * RAIN.splashRadius;
      const x = camera.x + Math.cos(a) * r;
      const z = camera.z + Math.sin(a) * r;
      const y = this.groundAt(x, camera.y + 30, z);
      if (y === null) continue;
      const i = this.next;
      this.next = (this.next + 1) % RAIN.splashes;
      this.alive[i] = 1;
      this.ages[i] = 0;
      const size = this.rng.range(0.25, 0.45);
      this.matrix.makeScale(size, 1, size).setPosition(x, y + 0.02, z);
      this.splashes.setMatrixAt(i, this.matrix);
    }
    // Draw all slots up to the highest one alive (dead ones fade to nothing in the shader).
    for (let i = 0; i < RAIN.splashes; i++) if (this.alive[i]) count = i + 1;
    for (let i = 0; i < count; i++) if (!this.alive[i]) this.ages[i] = 1;
    this.splashes.count = count;
    this.splashes.instanceMatrix.needsUpdate = true;
    this.ageAttr.needsUpdate = true;
  }

  dispose(): void {
    this.streaks.geometry.dispose();
    this.streakMaterial.dispose();
    this.splashes.geometry.dispose();
    this.splashMaterial.dispose();
  }
}
