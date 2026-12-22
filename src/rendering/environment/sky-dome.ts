import * as THREE from 'three';
import { GLSL_NOISE } from '../materials/glsl';
import { SKY, type SkyState } from './sky-model';

/** Depth of fog (m) the sky is seen through. */
const SKY_FOG_DEPTH = 450;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDisc;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uMoon;
uniform float uMoonPhase;
uniform float uStars;
uniform float uClouds;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec2 uCloudOffset;
uniform float uCloudDetail;
uniform vec3 uFogColor;
uniform float uFog;
uniform float uUnder;
varying vec3 vDir;
${GLSL_NOISE}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0
    ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55))
    : mix(uHorizon, uGround, clamp(-h * 6.0, 0.0, 1.0));

  // Stars: a hashed grid on the sphere, twinkle-free (they sit still with the sky).
  if (uStars > 0.001 && h > 0.0) {
    vec3 g = d * 220.0;
    vec3 cell = floor(g);
    float r = hc_hash13(cell);
    if (r > 0.985) {
      vec3 c = cell + 0.5 + 0.35 * (vec3(hc_hash13(cell + 1.7), hc_hash13(cell + 3.1), hc_hash13(cell + 5.3)) - 0.5);
      float s = (1.0 - smoothstep(0.0, 0.42, length(g - c)));
      col += vec3(0.85, 0.9, 1.0) * s * (r - 0.985) * 90.0 * uStars * smoothstep(0.0, 0.2, h);
    }
  }

  // Sun disc and glow.
  float sun = max(dot(d, uSunDir), 0.0);
  col += uSunDisc * (pow(sun, 900.0) * 18.0 + pow(sun, 12.0) * 0.35);

  // Moon: a disc with its phase shading and a soft halo.
  if (uMoon > 0.001) {
    float m = dot(d, uMoonDir);
    float disc = smoothstep(0.99955, 0.99965, m);
    if (disc > 0.0) {
      // Disc coordinates seen from the city (x to the right, y up, radius 1); the terminator is
      // an ellipse with semi-axis cos(2π·phase): waxing lights the right side, waning the left.
      vec3 right = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
      vec3 up = cross(right, uMoonDir);
      vec3 q = (d - uMoonDir * m) / 0.0283;
      float x = dot(q, right);
      float y = dot(q, up);
      float k = cos(uMoonPhase * 6.2831853) * sqrt(max(0.0, 1.0 - y * y));
      float lit = smoothstep(k - 0.08, k + 0.08, uMoonPhase < 0.5 ? x : -x);
      col += vec3(0.95, 0.95, 0.88) * disc * (0.08 + 1.6 * lit) * uMoon;
    }
    col += vec3(0.55, 0.62, 0.8) * pow(max(m, 0.0), 220.0) * 0.12 * uMoon;
  }

  // Clouds: one drifting fbm layer on a plane above the city, thinning toward the horizon.
  if (uClouds > 0.001 && h > 0.0) {
    vec2 uv = d.xz / (h + 0.08) * 0.9 + uCloudOffset;
    float n = hc_fbm(uv * 1.3) * 0.75 + hc_noise(uv * 5.0) * 0.25 * uCloudDetail;
    float cover = smoothstep(1.0 - uClouds * 1.05, 1.15 - uClouds * 0.85, n);
    float shade = smoothstep(0.2, 0.9, n);
    vec3 cloud = mix(uCloudLit, uCloudShade, shade);
    cloud += uSunDisc * pow(sun, 8.0) * 0.25 * (1.0 - shade);
    col = mix(col, cloud, cover * smoothstep(0.0, 0.12, h));
  }

  // Thick weather hides the sky: fully at the horizon, mostly overhead.
  col = mix(col, uFogColor, uFog * mix(1.0, 0.8, smoothstep(0.0, 0.6, max(h, 0.0))));
  // Under water nothing of the sky is seen past the murk: the water itself, as the fog paints it.
  if (uUnder > 0.5) col = uFogColor * (0.55 + 0.45 * smoothstep(-0.7, 0.9, h));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * The sky: gradient, sun, moon with its phase, stars and a drifting cloud layer, all driven by
 * a `SkyState`. Drawn after the opaque world at the far plane (depth test LessEqual), so only
 * the pixels the city leaves uncovered run the shader.
 */
export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly cloudOffset = new THREE.Vector2();

  constructor() {
    const v3 = (): { value: THREE.Vector3 } => ({ value: new THREE.Vector3(0, 1, 0) });
    const c = (): { value: THREE.Color } => ({ value: new THREE.Color() });
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uZenith: c(),
        uHorizon: c(),
        uGround: c(),
        uSunDisc: c(),
        uSunDir: v3(),
        uMoonDir: v3(),
        uMoon: { value: 0 },
        uMoonPhase: { value: 0.5 },
        uStars: { value: 0 },
        uClouds: { value: 0 },
        uCloudLit: c(),
        uCloudShade: c(),
        uCloudOffset: { value: this.cloudOffset },
        uCloudDetail: { value: 1 },
        uFogColor: c(),
        uFog: { value: 0 },
        uUnder: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;
    this.mesh.name = 'sky';
  }

  /** Copies the sky look; sun and moon directions are the true bodies (the key light is clamped). */
  apply(
    sky: SkyState,
    sun: { x: number; y: number; z: number },
    moon: { x: number; y: number; z: number },
    phase: number,
  ): void {
    const u = this.material.uniforms as Record<string, { value: unknown }>;
    (u['uZenith'].value as THREE.Color).copy(sky.zenith);
    (u['uHorizon'].value as THREE.Color).copy(sky.horizon);
    (u['uGround'].value as THREE.Color).copy(sky.ground);
    (u['uSunDisc'].value as THREE.Color).copy(sky.sunDisc);
    (u['uSunDir'].value as THREE.Vector3).set(sun.x, sun.y, sun.z);
    (u['uMoonDir'].value as THREE.Vector3).set(moon.x, moon.y, moon.z);
    u['uMoon'].value = sky.moon;
    u['uMoonPhase'].value = phase;
    u['uStars'].value = sky.stars;
    u['uClouds'].value = sky.clouds;
    (u['uCloudLit'].value as THREE.Color).copy(sky.cloudLit);
    (u['uCloudShade'].value as THREE.Color).copy(sky.cloudShade);
    (u['uFogColor'].value as THREE.Color).copy(sky.fogColor);
    // Only the fog above clear-air haze veils the dome.
    u['uFog'].value = 1 - Math.exp(-Math.max(0, sky.fogDensity - SKY.fogClear) * SKY_FOG_DEPTH);
  }

  /** Under water: the dome shows the water colour (`color`, the fog's) instead of the sky. */
  setUnderwater(on: boolean, color: THREE.Color): void {
    const u = this.material.uniforms as Record<string, { value: unknown }>;
    u['uUnder'].value = on ? 1 : 0;
    if (on) (u['uFogColor'].value as THREE.Color).copy(color);
  }

  /** Drifts the clouds with the wind (m/s, toward `dirX`, `dirZ`). */
  drift(dt: number, wind: number, dirX: number, dirZ: number): void {
    const k = dt * (0.004 + wind * 0.0016);
    this.cloudOffset.x += dirX * k;
    this.cloudOffset.y += dirZ * k;
  }

  /** Keeps the dome centred on the camera. */
  follow(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(10);
  }
}
