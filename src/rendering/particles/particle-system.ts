import * as THREE from 'three';

export interface ParticleSpec {
  /** Start size (m) and growth per second (m/s). */
  size: number;
  growth: number;
  life: number;
  r: number;
  g: number;
  b: number;
  /** Start opacity; fades to 0 over the life. */
  alpha: number;
  /** Upward acceleration (+ = rises like smoke, − = falls like sparks). */
  buoyancy: number;
  /** Velocity damping per second. */
  drag: number;
  /** Drawn as a line over the way of this many seconds instead of a dot (additive particles only). */
  streak?: number;
}

const VERTEX = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
#ifdef STREAKS
attribute vec3 aVelocity;
attribute float aStreak;
varying vec3 vLine;
#endif
uniform float uScale;
uniform float uMaxSize;
uniform float uLight;
varying vec4 vColor;
#include <fog_pars_vertex>
void main() {
  vColor = vec4(aColor.rgb * uLight, aColor.a);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float size = aSize * uScale / max(0.1, -mvPosition.z);
  #ifdef STREAKS
  // A line from where it is back to where it was, seen from here (pixels). The dot grows to hold it.
  vec4 tail = mvPosition - vec4(mat3(viewMatrix) * aVelocity * aStreak, 0.0);
  vec2 line = (tail.xy / max(0.1, -tail.z) - mvPosition.xy / max(0.1, -mvPosition.z)) * uScale;
  float whole = size + length(line);
  vLine = vec3(vec2(line.x, -line.y) * 0.5 / whole, size / whole);
  size = whole;
  mvPosition = 0.5 * (mvPosition + tail);
  #endif
  // Capped on screen: a blast right at the camera must not fill the view with overdraw.
  gl_PointSize = min(size, uMaxSize);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
varying vec4 vColor;
#ifdef STREAKS
varying vec3 vLine;
#endif
#include <fog_pars_fragment>
void main() {
  vec2 p = gl_PointCoord - 0.5;
  #ifdef STREAKS
  float along = clamp(dot(p, vLine.xy) / max(1e-6, dot(vLine.xy, vLine.xy)), -1.0, 1.0);
  p = (p - vLine.xy * along) / vLine.z;
  #endif
  float d = length(p);
  float a = vColor.a * (1.0 - smoothstep(0.1, 0.5, d));
  #ifdef STREAKS
  // (A dot has no tail: along is 0.)
  a *= 1.0 - 0.8 * max(0.0, along);
  #endif
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor.rgb, a);
  #include <fog_fragment>
}`;

/**
 * Pooled, CPU-simulated billboard particles drawn as one THREE.Points (soft round sprites, no
 * texture). One instance per blend mode: normal (smoke, dust, glass) and additive (fire, sparks).
 * Allocation-free per frame; the oldest particle is recycled when the pool is full.
 */
export class ParticleSystem {
  readonly points: THREE.Points;
  /** How much light falls on them (1: day). Smoke must not shine at night; what glows itself stays at 1. */
  light = 1;
  private readonly capacity: number;
  private count = 0;
  private cursor = 0;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly streak: Float32Array;
  /** Per particle: age, life, growth, start alpha, buoyancy, drag. */
  private readonly sim: Float32Array;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly uploads: readonly THREE.BufferAttribute[];
  private readonly uniforms = { uScale: { value: 400 }, uMaxSize: { value: 256 }, uLight: { value: 1 } };

  constructor(capacity: number, additive: boolean, name: string) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    this.streak = new Float32Array(capacity);
    this.sim = new Float32Array(capacity * 6);
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      'aColor',
      new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      'aSize',
      new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage),
    );
    if (additive) {
      this.geometry.setAttribute(
        'aVelocity',
        new THREE.BufferAttribute(this.vel, 3).setUsage(THREE.DynamicDrawUsage),
      );
      this.geometry.setAttribute(
        'aStreak',
        new THREE.BufferAttribute(this.streak, 1).setUsage(THREE.DynamicDrawUsage),
      );
    }
    this.geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      defines: additive ? { STREAKS: '' } : {},
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, this.uniforms]),
      transparent: true,
      depthWrite: false,
      fog: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.uploads = Object.values(this.geometry.attributes) as THREE.BufferAttribute[];
    // Keep a live reference to the merged uniform.
    this.uniforms.uScale = material.uniforms['uScale'] as { value: number };
    this.uniforms.uMaxSize = material.uniforms['uMaxSize'] as { value: number };
    this.uniforms.uLight = material.uniforms['uLight'] as { value: number };
    this.points = new THREE.Points(this.geometry, material);
    this.points.name = name;
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  get alive(): number {
    return this.count;
  }

  /** Share of the pool that is still free: whoever makes many small ones leaves room for the rest. */
  get room(): number {
    return 1 - this.count / this.capacity;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, spec: ParticleSpec): void {
    let i: number;
    if (this.count < this.capacity) i = this.count++;
    else {
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
    }
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = spec.r;
    this.col[i * 4 + 1] = spec.g;
    this.col[i * 4 + 2] = spec.b;
    this.col[i * 4 + 3] = spec.alpha;
    this.size[i] = spec.size;
    this.streak[i] = spec.streak ?? 0;
    const s = i * 6;
    this.sim[s] = 0;
    this.sim[s + 1] = spec.life;
    this.sim[s + 2] = spec.growth;
    this.sim[s + 3] = spec.alpha;
    this.sim[s + 4] = spec.buoyancy;
    this.sim[s + 5] = spec.drag;
  }

  /** Advances and uploads. `viewportHeight` and the camera FOV set the sprite scale. */
  update(dt: number, camera: THREE.PerspectiveCamera, viewportHeight: number): void {
    this.uniforms.uScale.value = viewportHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.uniforms.uMaxSize.value = viewportHeight * 0.3;
    this.uniforms.uLight.value = this.light;
    let i = 0;
    while (i < this.count) {
      const s = i * 6;
      const age = this.sim[s] + dt;
      const life = this.sim[s + 1];
      if (age >= life) {
        this.kill(i);
        continue;
      }
      this.sim[s] = age;
      const drag = Math.exp(-this.sim[s + 5] * dt);
      const p = i * 3;
      this.vel[p] = this.vel[p] * drag;
      this.vel[p + 1] = (this.vel[p + 1] + this.sim[s + 4] * dt) * drag;
      this.vel[p + 2] = this.vel[p + 2] * drag;
      this.pos[p] = this.pos[p] + this.vel[p] * dt;
      this.pos[p + 1] = this.pos[p + 1] + this.vel[p + 1] * dt;
      this.pos[p + 2] = this.pos[p + 2] + this.vel[p + 2] * dt;
      this.size[i] = Math.max(0.01, this.size[i] + this.sim[s + 2] * dt);
      const t = age / life;
      this.col[i * 4 + 3] = this.sim[s + 3] * (1 - t) * Math.min(1, t * 8 + 0.2);
      i++;
    }
    this.geometry.setDrawRange(0, this.count);
    if (this.count > 0) for (const attribute of this.uploads) attribute.needsUpdate = true;
  }

  clear(): void {
    this.count = 0;
    this.geometry.setDrawRange(0, 0);
  }

  /** Swap-remove particle i with the last live one. */
  private kill(i: number): void {
    const last = --this.count;
    if (i === last) return;
    this.pos.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.vel.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.col.copyWithin(i * 4, last * 4, last * 4 + 4);
    this.size[i] = this.size[last];
    this.streak[i] = this.streak[last];
    this.sim.copyWithin(i * 6, last * 6, last * 6 + 6);
  }
}

/** Ready-made looks. */
export const PARTICLES = {
  smoke: {
    size: 0.8,
    growth: 1.4,
    life: 2.6,
    r: 0.35,
    g: 0.35,
    b: 0.36,
    alpha: 0.45,
    buoyancy: 1.6,
    drag: 0.8,
  },
  blackSmoke: {
    size: 1.2,
    growth: 2.2,
    life: 3.5,
    r: 0.08,
    g: 0.08,
    b: 0.08,
    alpha: 0.6,
    buoyancy: 2.2,
    drag: 0.6,
  },
  /** From a boiling engine. */
  steam: {
    size: 0.5,
    growth: 1.6,
    life: 1.7,
    r: 0.86,
    g: 0.88,
    b: 0.9,
    alpha: 0.13,
    buoyancy: 1.4,
    drag: 0.9,
  },
  fire: { size: 0.7, growth: 0.6, life: 0.55, r: 1.0, g: 0.45, b: 0.1, alpha: 0.9, buoyancy: 3.5, drag: 1.2 },
  flash: { size: 7, growth: 10, life: 0.3, r: 1.0, g: 0.85, b: 0.55, alpha: 1, buoyancy: 0, drag: 0 },
  fireball: { size: 2.5, growth: 6, life: 0.9, r: 1.0, g: 0.5, b: 0.12, alpha: 0.9, buoyancy: 3, drag: 2 },
  spark: {
    size: 0.08,
    growth: -0.03,
    streak: 0.025,
    life: 0.7,
    r: 1.0,
    g: 0.75,
    b: 0.3,
    alpha: 1,
    buoyancy: -9.8,
    drag: 0.3,
  },
  /** Metal that slides along something hard. Brighter than white: it has to show by day too. */
  scrapeSpark: {
    size: 0.045,
    growth: -0.02,
    streak: 0.04,
    life: 0.85,
    r: 4,
    g: 2.4,
    b: 0.8,
    alpha: 1,
    buoyancy: -9.8,
    drag: 0.4,
  },
  glass: {
    size: 0.07,
    growth: 0,
    life: 1.1,
    r: 0.75,
    g: 0.85,
    b: 0.9,
    alpha: 0.9,
    buoyancy: -9.8,
    drag: 0.4,
  },
  dust: {
    size: 0.5,
    growth: 1.2,
    life: 1.2,
    r: 0.55,
    g: 0.52,
    b: 0.48,
    alpha: 0.35,
    buoyancy: 0.4,
    drag: 2.5,
  },
  /** From a tyre that slides. */
  tyreSmoke: {
    size: 0.7,
    growth: 1.8,
    life: 1.8,
    r: 0.62,
    g: 0.62,
    b: 0.64,
    alpha: 0.15,
    buoyancy: 0.9,
    drag: 1.6,
  },
  /** Behind a wheel on dry loose ground. */
  wheelDust: {
    size: 0.4,
    growth: 1.5,
    life: 1.6,
    r: 0.5,
    g: 0.44,
    b: 0.35,
    alpha: 0.2,
    buoyancy: 0.35,
    drag: 1.8,
  },
  /** Bits of soil and gravel thrown by a wheel that slides. */
  soil: {
    size: 0.09,
    growth: 0,
    life: 0.7,
    r: 0.13,
    g: 0.1,
    b: 0.06,
    alpha: 0.95,
    buoyancy: -9.8,
    drag: 0.3,
  },
  /** Fine water behind a wheel on a wet road. */
  roadSpray: {
    size: 0.5,
    growth: 2.4,
    life: 0.75,
    r: 0.7,
    g: 0.74,
    b: 0.78,
    alpha: 0.075,
    buoyancy: -1.2,
    drag: 1.8,
  },
  /** Water thrown up by a vehicle hitting the surface (falls back). */
  splash: {
    size: 0.45,
    growth: 1.1,
    life: 1.1,
    r: 0.85,
    g: 0.92,
    b: 0.96,
    alpha: 0.75,
    buoyancy: -9.8,
    drag: 0.6,
  },
  /** Fine spray and mist over a splash. */
  spray: {
    size: 0.9,
    growth: 2.2,
    life: 1.6,
    r: 0.9,
    g: 0.95,
    b: 0.98,
    alpha: 0.3,
    buoyancy: -1.5,
    drag: 1.6,
  },
  /** Foam on the surface where a vehicle sinks (air escaping). */
  foam: {
    size: 0.22,
    growth: 0.22,
    life: 1.6,
    r: 0.88,
    g: 0.94,
    b: 0.95,
    alpha: 0.4,
    buoyancy: 0,
    drag: 3,
  },
  /** Air bubbles rising out of a flooding vehicle under water. */
  bubble: {
    size: 0.09,
    growth: 0.05,
    life: 2.4,
    r: 0.75,
    g: 0.9,
    b: 0.95,
    alpha: 0.6,
    buoyancy: 2.2,
    drag: 1.8,
  },
} satisfies Record<string, ParticleSpec>;
