import * as THREE from 'three';

/** Shared GLSL helpers (hash, value noise, fbm) injected into procedural materials. */
export const GLSL_NOISE = /* glsl */ `
float hc_hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hc_hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float hc_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hc_hash12(i);
  float b = hc_hash12(i + vec2(1.0, 0.0));
  float c = hc_hash12(i + vec2(0.0, 1.0));
  float d = hc_hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float hc_fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * hc_noise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
// Antialiased band: 1 inside [edge0, edge1], fading over one pixel.
float hc_band(float x, float edge0, float edge1) {
  float w = fwidth(x) + 1e-4;
  return smoothstep(edge0 - w, edge0 + w, x) * (1.0 - smoothstep(edge1 - w, edge1 + w, x));
}
// Puddles (0..1) on flat ground at world xz for a puddle cover 0..1 (the ground material and the
// wet-reflection pass must agree, so both use this).
float hc_puddle(vec2 w, float cover) {
  if (cover < 0.01) return 0.0;
  float n = hc_fbm(w * 0.11 + 7.3) * 0.75 + hc_noise(w * 0.9) * 0.25;
  return smoothstep(0.8 - 0.34 * cover, 0.85 - 0.32 * cover, n);
}
`;

/** Uniforms shared by every procedural material (time of day, wetness, …). */
export interface SharedMaterialUniforms {
  /** Artificial lights 0 (day) … 1 (night). */
  uNight: { value: number };
  uTime: { value: number };
  /** Surface wetness 0..1 and puddle cover 0..1. */
  uWet: { value: number };
  uPuddles: { value: number };
  /** Rain intensity 0..1 (ripples in puddles). */
  uRain: { value: number };
  /** Wind: direction (x, z) times speed (m/s); sways trees. */
  uWind: { value: THREE.Vector2 };
  /** Baked street-lamp light (see rendering/environment/light-map) and its world transform. */
  uLightMap: { value: THREE.Texture };
  uLightMapXform: { value: THREE.Vector4 };
}

const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
BLACK.needsUpdate = true;

export function createSharedUniforms(): SharedMaterialUniforms {
  return {
    uNight: { value: 0 },
    uTime: { value: 0 },
    uWet: { value: 0 },
    uPuddles: { value: 0 },
    uRain: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uLightMap: { value: BLACK },
    uLightMapXform: { value: new THREE.Vector4(0, 0, 1, 1) },
  };
}

/**
 * Weather and lamp-light declarations for procedural materials (needs GLSL_NOISE first):
 * wetness, puddles, rain, the baked lamp map (`hc_lamp`) and rain rings in puddles
 * (`hc_ripple`, a world-space xz tilt of the normal).
 */
export const GLSL_WEATHER = /* glsl */ `
uniform float uWet;
uniform float uPuddles;
uniform float uRain;
uniform sampler2D uLightMap;
uniform vec4 uLightMapXform;
float hc_lamp(vec2 w) {
  return texture2D(uLightMap, (w - uLightMapXform.xy) * uLightMapXform.zw).r;
}
vec2 hc_ripple(vec2 w, float t) {
  vec2 cell = floor(w * 1.4);
  vec2 f = fract(w * 1.4);
  float h = hc_hash12(cell);
  float phase = fract(t * 1.3 + h);
  vec2 c = vec2(hc_hash12(cell + 3.7), hc_hash12(cell + 9.1)) * 0.6 + 0.2;
  vec2 d = f - c;
  float r = length(d);
  float radius = phase * 0.45;
  float ring = (1.0 - smoothstep(0.0, 0.05, abs(r - radius))) * (1.0 - phase) * sin((r - radius) * 60.0);
  return r > 1e-3 ? d / r * ring : vec2(0.0);
}
`;

/** Warm colour of the street lamps' light on the ground. */
export const LAMP_GLSL_COLOR = 'vec3(1.0, 0.78, 0.5)';

/** Binds the weather and lamp uniforms of `GLSL_WEATHER` to a shader. */
export function bindWeatherUniforms(
  uniforms: Record<string, THREE.IUniform>,
  shared: SharedMaterialUniforms,
): void {
  uniforms['uWet'] = shared.uWet;
  uniforms['uPuddles'] = shared.uPuddles;
  uniforms['uRain'] = shared.uRain;
  uniforms['uLightMap'] = shared.uLightMap;
  uniforms['uLightMapXform'] = shared.uLightMapXform;
}
