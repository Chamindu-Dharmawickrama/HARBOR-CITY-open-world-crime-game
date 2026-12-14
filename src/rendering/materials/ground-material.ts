import * as THREE from 'three';
import {
  bindWeatherUniforms,
  GLSL_NOISE,
  GLSL_WEATHER,
  LAMP_GLSL_COLOR,
  type SharedMaterialUniforms,
} from './glsl';

/**
 * Procedural ground material: one draw call renders terrain, roads (with lane markings,
 * crosswalks and stop lines), sidewalks, kerbs, plazas, gravel yards, seawalls, tunnel tiles and
 * steel. Surface type comes from the per-vertex `aData.x` (flat-interpolated).
 *
 * Road ribbons: aUv = (lateral offset m, distance along m); aData = (1, lanes/dir, flags, length)
 * where flags = startCrosswalk + 2·endCrosswalk + 4·classCode + 32·round(halfWidth·4).
 *
 * Weather: wet surfaces darken and turn glossy (paving more than grass), flat paving collects
 * puddles (the shared hc_puddle mask) that ripple in the rain; at night the baked lamp map lights
 * the ground under the street lamps.
 */
export function createGroundMaterial(
  shared: SharedMaterialUniforms,
  detail = true,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: 'ground',
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
  });
  // Without detail (Low): no crack networks, repair patches or manholes.
  if (detail) material.defines = { HC_SURFACE_DETAIL: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uNight'] = shared.uNight;
    shader.uniforms['uTime'] = shared.uTime;
    bindWeatherUniforms(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 aUv;
attribute vec4 aData;
flat varying float vSurface;
varying vec4 vGData;
varying vec2 vGUv;
varying vec3 vGWorld;
varying float vGUp;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vSurface = aData.x;
vGData = aData;
vGUv = aUv;
vGWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vGUp = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz).y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
uniform float uTime;
flat varying float vSurface;
varying vec4 vGData;
varying vec2 vGUv;
varying vec3 vGWorld;
varying float vGUp;
${GLSL_NOISE}
${GLSL_WEATHER}
// Antialiased periodic lines (see facade-glsl for the building twin).
float hc_lines(float x, float period, float width) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float w = fwidth(x) + 1e-5;
  float c = 1.0 - smoothstep(0.5 * (width - w), 0.5 * (width + w), d);
  return mix(c, width / period, smoothstep(0.25 * period, 0.6 * period, w));
}
// Crack network: borders of a jittered Voronoi tiling (block / alligator cracking), made ragged
// by a little noise. p in cell units (~1 cell per crack block); mpp = cell units per pixel.
float hc_crack(vec2 p, float mpp) {
  p += (vec2(hc_noise(p * 3.1), hc_noise(p * 3.1 + 5.2)) - 0.5) * 0.3;
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = vec2(hc_hash12(i + g), hc_hash12(i + g + 17.3)) * 0.8 + 0.1;
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.0, 0.012 + mpp, d2 - d1);
}
vec3 hc_ground(out float rough, out float metal, out vec3 emissiveOut) {
  rough = 0.9;
  metal = 0.0;
  emissiveOut = vec3(0.0);
  int s = int(vSurface + 0.5);
  vec2 w = vGWorld.xz;
  float n = hc_fbm(w * 0.35);
  float fine = hc_noise(w * 6.0);
  // Metres per pixel: fine detail fades out before it can shimmer.
  float mpp = fwidth(w.x) + fwidth(w.y);
  float near = 1.0 - smoothstep(0.012, 0.045, mpp);
  float mid = 1.0 - smoothstep(0.05, 0.25, mpp);
  float grit = mix(0.5, hc_noise(w * 41.0), near);
  vec3 result = vec3(0.5);
  if (s == 0) {
    // Grass: lush and dry patches, darker clumps, worn earth, blades up close.
    rough = 0.97;
    float patchy = hc_fbm(w * 0.07 + 5.0);
    vec3 lush = vec3(0.12, 0.22, 0.065);
    vec3 dry = vec3(0.29, 0.31, 0.15);
    vec3 c = mix(lush, dry, smoothstep(0.38, 0.78, patchy));
    c = mix(c, lush * 0.7, smoothstep(0.5, 0.8, n) * 0.5);
    c *= 0.84 + 0.3 * fine;
    c *= 0.88 + 0.24 * mix(0.5, hc_noise(w * 23.0), near);
    c = mix(c, vec3(0.25, 0.2, 0.14), smoothstep(0.72, 0.92, hc_fbm(w * 0.23 + 2.0)) * 0.7);
    result = c;
  } else if (s == 1 || s == 6) {
    rough = 0.88 - 0.06 * fine;
    // Aggregate, long patches of older and newer surface, hairline cracks.
    vec3 asphalt = vec3(0.118, 0.116, 0.112) * (0.8 + 0.34 * n + 0.08 * (fine - 0.5)) * (0.88 + 0.24 * grit);
    #ifdef HC_SURFACE_DETAIL
    float crackZone = smoothstep(0.62, 0.74, hc_noise(w * 0.08 + 9.0)) * mid;
    if (crackZone > 0.0) asphalt *= 1.0 - 0.45 * hc_crack(w * 0.6, mpp * 0.6) * crackZone;
    #endif
    if (s == 6) {
      asphalt *= 1.18;
      float stall = hc_lines(w.x, 2.7, 0.11);
      // Oil drips in the middle of the bays.
      float oil = (1.0 - smoothstep(0.3, 0.9, abs(fract(w.x / 2.7) - 0.5) * 2.7)) * smoothstep(0.5, 0.75, hc_fbm(w * 0.9));
      asphalt *= 1.0 - 0.35 * oil;
      result = mix(asphalt, vec3(0.72, 0.71, 0.66), stall * 0.65);
    } else if (vGData.y < 0.5) {
      result = asphalt;
    } else {
    float lanes = vGData.y;
    float flags = vGData.z;
    float halfWidth = floor(flags / 32.0) / 4.0;
    float rest = flags - floor(flags / 32.0) * 32.0;
    float cls = floor(rest / 4.0);
    float startCross = mod(rest, 2.0);
    float endCross = mod(floor(rest / 2.0), 2.0);
    float u = vGUv.x;
    float v = vGUv.y;
    float len = vGData.w;
    float kerb = max(1.0, halfWidth - 0.5);
    float laneW = kerb / lanes;
    #ifdef HC_SURFACE_DETAIL
    // Repair patches: rectangles of newer (darker) or older (greyer) surface with sealed seams.
    vec2 pcell = vec2(floor(u / 2.8), floor(v / 7.5));
    float ph = hc_hash12(pcell + vec2(len * 0.37, cls));
    vec2 pf = vec2(fract(u / 2.8), fract(v / 7.5));
    if (ph > 0.88) {
      float inPatch = step(0.12, pf.x) * step(pf.x, 0.88) * step(0.1, pf.y) * step(pf.y, 0.75 + 0.2 * ph);
      asphalt = mix(asphalt, asphalt * (ph > 0.94 ? 0.68 : 1.22), inPatch);
      float seam = max(hc_lines(u - 0.12 * 2.8, 2.8, 0.05), hc_lines(v - 0.1 * 7.5, 7.5, 0.05)) * step(0.06, pf.x) * step(pf.x, 0.94) * near;
      asphalt *= 1.0 - 0.4 * seam * inPatch;
    }
    #endif
    // Each lane: an oil line down the middle, lighter polished wheel tracks either side.
    float lcm = (fract(abs(u) / laneW) - 0.5) * laneW;
    float oil = (1.0 - smoothstep(0.15, 0.55, abs(lcm))) * (0.4 + 0.6 * hc_noise(vec2(u * 2.0, v * 0.25)));
    float tracks = 1.0 - smoothstep(0.2, 0.5, abs(abs(lcm) - 0.85));
    asphalt *= (1.0 - 0.22 * oil * mid) * (1.0 + 0.1 * tracks * mid);
    rough -= 0.14 * tracks;
    // Grime and grit along the kerb.
    asphalt *= 1.0 - 0.22 * smoothstep(kerb - 0.8, kerb - 0.05, abs(u));
    float paint = 0.0;
    vec3 paintColor = vec3(0.8, 0.8, 0.76);
    // Centre line: double yellow (not on alleys).
    if (cls != 2.0) {
      float yellow = hc_band(u, -0.22, -0.1) + hc_band(u, 0.1, 0.22);
      if (yellow > 0.0) { paint = yellow; paintColor = vec3(0.8, 0.6, 0.1); }
    }
    // Lane dividers: dashed white.
    float dash = step(fract(v / 9.0), 0.33);
    for (int k = 1; k < 4; k++) {
      float fk = float(k);
      if (fk >= lanes) break;
      paint = max(paint, (hc_band(u, fk * laneW - 0.08, fk * laneW + 0.08) + hc_band(u, -fk * laneW - 0.08, -fk * laneW + 0.08)) * dash);
    }
    // Edge lines on major roads.
    if (cls == 0.0 || cls == 3.0 || cls == 4.0 || cls == 5.0) {
      paint = max(paint, hc_band(abs(u), kerb - 0.35, kerb - 0.2));
    }
    // Crosswalks and stop lines near junction ends.
    float fromStart = v;
    float fromEnd = len - v;
    float zebra = step(fract((u + 50.0) / 1.0), 0.5) * step(abs(u), kerb - 0.3);
    if (startCross > 0.5 && fromStart > 0.6 && fromStart < 3.6) paint = max(paint, zebra);
    if (endCross > 0.5 && fromEnd > 0.6 && fromEnd < 3.6) paint = max(paint, zebra);
    if (startCross > 0.5) paint = max(paint, hc_band(fromStart, 4.1, 4.5) * step(u, 0.0));
    if (endCross > 0.5) paint = max(paint, hc_band(fromEnd, 4.1, 4.5) * step(0.0, u));
    // Worn paint: rubbed off in patches and in the wheel tracks.
    paint *= (0.55 + 0.45 * smoothstep(0.25, 0.6, hc_fbm(w * 1.6))) * (1.0 - 0.35 * tracks) * (0.8 + 0.2 * grit);
    rough = mix(rough, 0.6, paint);
    vec3 road = mix(asphalt, paintColor, clamp(paint, 0.0, 1.0));
    #ifdef HC_SURFACE_DETAIL
    // Manholes and drain covers: one per 40 m stretch, in a hashed lane.
    float mc = floor(v / 40.0);
    float mh = hc_hash12(vec2(mc, len + cls * 7.0));
    float mv = mc * 40.0 + 8.0 + 24.0 * fract(mh * 7.1);
    float mu = (floor(fract(mh * 3.3) * lanes) + 0.5) * laneW * (mh > 0.5 ? 1.0 : -1.0);
    float md = length(vec2(u - mu, v - mv));
    if (mh > 0.25 && md < 0.4 && mv < len - 6.0 && mv > 6.0) {
      float aa = mpp * 0.7 + 1e-4;
      float disc = 1.0 - smoothstep(0.33 - aa, 0.33 + aa, md);
      vec3 iron = vec3(0.13, 0.125, 0.12) * (0.85 + 0.3 * hc_lines(md, 0.07, 0.025) * near);
      road = mix(road, iron, disc);
      road *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.03 + aa, abs(md - 0.345)));
      rough = mix(rough, 0.55, disc);
      metal = mix(metal, 0.5, disc);
    }
    #endif
    result = road;
    }
  } else if (s == 2) {
    // Concrete sidewalk slabs: per-slab tone, joints, stains, gum, the odd cracked slab.
    rough = 0.9;
    vec2 tid = floor(w / 1.5);
    float slab = hc_hash12(tid);
    vec3 c = vec3(0.44, 0.435, 0.42) * (0.93 + 0.12 * slab) * (0.9 + 0.12 * n) * (0.93 + 0.12 * grit);
    c *= 1.0 - 0.16 * smoothstep(0.6, 0.85, hc_fbm(w * 0.45 + 17.0));
    c *= 1.0 - 0.4 * step(0.988, hc_hash12(floor(w * 8.0))) * near;
    float joint = max(hc_lines(w.x, 1.5, 0.014), hc_lines(w.y, 1.5, 0.014));
    c *= 1.0 - 0.55 * joint;
    #ifdef HC_SURFACE_DETAIL
    if (slab > 0.88 && mid > 0.0) c *= 1.0 - 0.4 * hc_crack(w * 1.3 + slab * 40.0, mpp * 1.3) * mid;
    #endif
    result = c;
  } else if (s == 3) {
    // Kerb: lighter worn top, grimy face, joints.
    rough = 0.88;
    vec3 c = vec3(0.47, 0.46, 0.44) * (0.88 + 0.18 * n) * (0.93 + 0.12 * grit);
    c *= 1.0 - 0.4 * hc_lines(w.x + w.y, 1.2, 0.012) * mid;
    c *= mix(0.72, 1.0, smoothstep(0.4, 0.9, vGUp));
    result = c;
  } else if (s == 4) {
    // Yard hardstanding: big cast concrete slabs broken by gravel patches, oil and rust stains.
    rough = 0.95;
    float slab = hc_hash12(floor(w / 6.0) + 3.0);
    vec3 concrete = vec3(0.4, 0.39, 0.37) * (0.9 + 0.12 * slab) * (0.85 + 0.2 * n) * (0.9 + 0.2 * grit);
    concrete *= 1.0 - 0.45 * max(hc_lines(w.x, 6.0, 0.02), hc_lines(w.y, 6.0, 0.02)) * mid;
    #ifdef HC_SURFACE_DETAIL
    if (slab > 0.7 && mid > 0.0) concrete *= 1.0 - 0.4 * hc_crack(w * 0.5, mpp * 0.5) * mid;
    #endif
    vec3 gravel = mix(vec3(0.3, 0.28, 0.25), vec3(0.42, 0.4, 0.36), fine) * (0.8 + 0.4 * grit);
    vec3 c = mix(concrete, gravel, smoothstep(0.55, 0.7, hc_fbm(w * 0.06 + 11.0)));
    c *= 1.0 - 0.3 * smoothstep(0.62, 0.85, hc_fbm(w * 0.35 + 4.0));
    c = mix(c, c * vec3(1.1, 0.85, 0.65), 0.4 * smoothstep(0.7, 0.9, hc_fbm(w * 0.2 + 21.0)));
    result = c;
  } else if (s == 5) {
    rough = 0.92;
    float row = floor(vGWorld.y / 0.9);
    float along = (vGWorld.x + vGWorld.z) / 1.8 + row * 0.5;
    float mortar = 1.0 - 0.35 * (hc_band(fract(vGWorld.y / 0.9), -0.04, 0.04) + hc_band(fract(along), -0.03, 0.03));
    float block = hc_hash12(vec2(floor(along), row));
    // Tide line: darker, greener stone low on the seawall.
    float wet = 1.0 - smoothstep(0.2, 1.6, vGWorld.y);
    vec3 c = vec3(0.33, 0.31, 0.28) * (0.8 + 0.35 * block) * mortar * (0.9 + 0.2 * grit);
    result = mix(c, vec3(0.12, 0.14, 0.1), wet * 0.7);
  } else if (s == 7) {
    rough = 0.45;
    vec3 tileCol = vec3(0.70, 0.70, 0.66);
    vec2 t = fract(vec2(vGWorld.x + vGWorld.z, vGWorld.y) / vec2(0.6, 0.3));
    tileCol *= 1.0 - 0.25 * (hc_band(t.x, -0.03, 0.03) + hc_band(t.y, -0.05, 0.05));
    float ceiling = step(0.5, -vGUp);
    float lamp = step(fract((vGWorld.x + vGWorld.z) / 9.0), 0.22) * ceiling;
    emissiveOut = vec3(1.0, 0.86, 0.6) * lamp * 2.5;
    result = tileCol;
  } else if (s == 8) {
    rough = 0.55;
    metal = 0.5;
    result = vec3(0.6) * (0.85 + 0.15 * n);
  } else if (s == 9) {
    // Plaza: large stone flags laid in courses, smaller setts between them.
    rough = 0.86;
    vec2 cell = floor(w / 3.0);
    float t = hc_hash12(cell);
    float joint = max(hc_lines(w.x, 3.0, 0.02), hc_lines(w.y, 3.0, 0.02));
    float sett = max(hc_lines(w.x, 0.5, 0.012), hc_lines(w.y, 0.5, 0.012)) * step(0.7, t);
    vec3 c = mix(vec3(0.5, 0.46, 0.4), vec3(0.6, 0.56, 0.5), t) * (0.92 + 0.12 * grit) * (0.9 + 0.12 * n);
    c *= 1.0 - 0.3 * joint - 0.25 * sett;
    result = c;
  }
  return result;
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float hcRough;
float hcMetal;
vec3 hcEmissive;
diffuseColor.rgb *= hc_ground(hcRough, hcMetal, hcEmissive);
float hcPud = 0.0;
{
  int hs = int(vSurface + 0.5);
  float hcFlat = smoothstep(0.85, 0.97, vGUp);
  if (uWet > 0.001 && hs != 7) {
    float soak = hs == 0 ? 0.55 : (hs == 4 ? 0.7 : 1.0);
    diffuseColor.rgb *= 1.0 - 0.4 * uWet * soak;
    hcRough = mix(hcRough, hs == 0 ? 0.55 : 0.2, uWet * soak);
    if (hs == 1 || hs == 2 || hs == 3 || hs == 6 || hs == 9) {
      hcPud = hc_puddle(vGWorld.xz, uPuddles) * hcFlat;
      diffuseColor.rgb *= 1.0 - 0.35 * hcPud;
      hcRough = mix(hcRough, 0.02, hcPud);
    }
  }
  if (uNight > 0.001 && hs != 7) {
    hcEmissive += diffuseColor.rgb * ${LAMP_GLSL_COLOR} * hc_lamp(vGWorld.xz) * uNight * 2.4 * (0.3 + 0.7 * hcFlat);
  }
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (hcPud > 0.05 && uRain > 0.01) {
  vec2 hcR = hc_ripple(vGWorld.xz, uTime) * uRain * hcPud * 0.5;
  normal = normalize(normal + (viewMatrix * vec4(hcR.x, 0.0, hcR.y, 0.0)).xyz);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = hcRough;`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = hcMetal;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += hcEmissive;`,
      );
  };
  material.customProgramCacheKey = () => 'hc-ground-v3';
  return material;
}
