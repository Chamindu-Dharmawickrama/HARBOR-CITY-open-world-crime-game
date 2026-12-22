import * as THREE from 'three';
import type { Rng } from '../../core/rng';

/** Specks of silt and plankton hanging in the water: a box of them wrapped around the camera. */
export const MOTES = {
  count: 700,
  /** Edge of the box around the eye (m); motes fade out toward it. */
  box: 22,
  /** Size of a mote (m) and its slow drift (m/s). */
  size: 0.035,
  drift: [0.045, 0.025, 0.03],
} as const;

const f = (n: number): string => n.toFixed(4);

const VERTEX = /* glsl */ `
uniform vec3 uCenter;
uniform float uTime;
uniform float uScale;
attribute float aSeed;
varying float vAlpha;
#include <fog_pars_vertex>
void main() {
  float S = ${f(MOTES.box)};
  vec3 drift = vec3(${f(MOTES.drift[0])}, ${f(MOTES.drift[1])}, ${f(MOTES.drift[2])}) * uTime
    + 0.25 * vec3(sin(uTime * 0.4 + aSeed * 6.28), sin(uTime * 0.3 + aSeed * 9.1), cos(uTime * 0.35 + aSeed * 4.7));
  vec3 p = mod(position + drift - uCenter + 0.5 * S, S) - 0.5 * S;
  vAlpha = (1.0 - smoothstep(0.3 * S, 0.5 * S, length(p))) * (0.45 + 0.55 * aSeed);
  vec4 mvPosition = viewMatrix * vec4(p + uCenter, 1.0);
  gl_PointSize = clamp(${f(MOTES.size)} * (0.6 + 0.8 * aSeed) * uScale / max(0.05, -mvPosition.z), 1.0, 6.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
#include <fog_pars_fragment>
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = vAlpha * (1.0 - smoothstep(0.15, 0.5, d));
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
  #include <fog_fragment>
}`;

interface MoteUniforms {
  uCenter: { value: THREE.Vector3 };
  uTime: { value: number };
  uScale: { value: number };
  uColor: { value: THREE.Color };
}

/** Points drawn only while the camera is under water (`visible`). One draw, no per-frame upload. */
export class UnderwaterMotes {
  readonly points: THREE.Points;
  private readonly uniforms: MoteUniforms;

  constructor(rng: Rng) {
    const n = MOTES.count;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rng.range(0, MOTES.box);
      pos[i * 3 + 1] = rng.range(0, MOTES.box);
      pos[i * 3 + 2] = rng.range(0, MOTES.box);
      seed[i] = rng.next();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const material = new THREE.ShaderMaterial({
      name: 'underwaterMotes',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uCenter: { value: new THREE.Vector3() },
          uTime: { value: 0 },
          uScale: { value: 400 },
          uColor: { value: new THREE.Color(0.3, 0.4, 0.38) },
        },
      ]),
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    // Live references to the merged uniforms.
    this.uniforms = material.uniforms as unknown as MoteUniforms;
    this.points = new THREE.Points(geometry, material);
    this.points.name = 'underwaterMotes';
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.points.visible = false;
  }

  /** Follows the eye; `light` is the water's lit colour (the motes scatter it, a little brighter). */
  update(camera: THREE.PerspectiveCamera, time: number, light: THREE.Color, viewportHeight: number): void {
    const u = this.uniforms;
    u.uCenter.value.copy(camera.position);
    u.uTime.value = time;
    u.uScale.value = viewportHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
    u.uColor.value.copy(light).multiplyScalar(2.6);
  }
}
