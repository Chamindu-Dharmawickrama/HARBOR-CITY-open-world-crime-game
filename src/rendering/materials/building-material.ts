import * as THREE from 'three';
import {
  bindWeatherUniforms,
  GLSL_NOISE,
  GLSL_WEATHER,
  LAMP_GLSL_COLOR,
  type SharedMaterialUniforms,
} from './glsl';
import { GLSL_FACADE } from './facade-glsl';

/**
 * Procedural facade/roof material. Walls: aUv = (metres along the perimeter, metres above the
 * building base); aData = (style, floorHeight, bayWidth, seed). Styles 0–5 are facades
 * (glass, office, brick, shopfront, industrial, house; see facade-glsl: recessed windows with
 * interior-mapped rooms, frames, blinds, storefronts, doors, wall materials and weathering);
 * 20–24 are roofs (flat, tiles, metal, skylight, parapet cap). Rooms light up at night (uNight)
 * per window. Rain darkens walls a little and roofs more and makes both glossier; street lamps
 * (the baked lamp map) light the lowest floors at night.
 */
export function createBuildingMaterial(
  shared: SharedMaterialUniforms,
  detail = true,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: 'buildings',
    vertexColors: true,
    roughness: 0.85,
    metalness: 0,
  });
  // Without detail (Low) windows show a flat interior tone instead of mapped rooms.
  if (detail) material.defines = { HC_SURFACE_DETAIL: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uNight'] = shared.uNight;
    bindWeatherUniforms(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 aUv;
attribute vec4 aData;
flat varying vec4 vBData;
varying vec2 vBUv;
varying vec3 vBWorld;
varying vec3 vBNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vBData = aData;
vBUv = aUv;
vBWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vBNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
flat varying vec4 vBData;
varying vec2 vBUv;
varying vec3 vBWorld;
varying vec3 vBNormal;
${GLSL_NOISE}
${GLSL_WEATHER}
${GLSL_FACADE}
// Returns (window mask, window lit amount) for a facade point.
vec3 hc_building(vec3 base, out float rough, out float metal, out vec3 emissiveOut, out vec3 tilt) {
  // One exit (early returns make the D3D compiler warn about an uninitialised result).
  rough = 0.85;
  metal = 0.0;
  emissiveOut = vec3(0.0);
  tilt = vec3(0.0);
  vec3 result;
  int style = int(vBData.x + 0.5);
  float seed = vBData.w;
  vec2 uv = vBUv;
  if (style >= 20) {
    vec2 w = vBWorld.xz;
    float mpp = fwidth(w.x) + fwidth(w.y);
    float fine = 1.0 - smoothstep(0.02, 0.08, mpp);
    if (style == 20) {
      // Membrane / gravel roof: patched sheets, darker where water pools, a lighter worn path.
      rough = 0.95;
      vec2 sheet = floor(w / vec2(4.0, 1.9));
      float sheetTone = hc_hash12(sheet + seed);
      result = base * (0.78 + 0.3 * hc_fbm(w * 0.7)) * (0.92 + 0.12 * sheetTone);
      result *= 1.0 - 0.12 * max(hc_lines(w.x, 4.0, 0.06), hc_lines(w.y, 1.9, 0.06)) * fine;
      result *= 1.0 - 0.18 * smoothstep(0.55, 0.8, hc_fbm(w * 0.18 + seed));
      result *= 0.94 + 0.12 * hc_noise(w * 9.0) * fine;
    } else if (style == 21) {
      // Clay / slate tiles: rows, per-tile tone, moss in the shade of the overlaps.
      rough = 0.8;
      float rowY = vBWorld.y / 0.3;
      float row = floor(rowY);
      float along = (w.x + w.y) / 0.32 + 0.5 * mod(row, 2.0);
      float tone = hc_hash12(vec2(floor(along), row) + seed);
      float lap = hc_lines(rowY * 0.3, 0.3, 0.035);
      result = base * (0.82 + 0.3 * tone * fine) * (1.0 - 0.35 * lap) * (0.9 + 0.2 * hc_noise(w * 2.0));
      result *= 1.0 - 0.15 * hc_lines(along * 0.32, 0.32, 0.02) * fine;
      result = mix(result, vec3(0.16, 0.2, 0.1), 0.25 * smoothstep(0.6, 0.85, hc_fbm(w * 0.9 + seed)));
    }
    else if (style == 22) { rough = 0.5; metal = 0.6; result = vec3(0.55, 0.57, 0.58) * (0.85 + 0.15 * hc_band(fract((w.x + w.y) / 0.6), 0.0, 0.2)); }
    else if (style == 23) { rough = 0.12; metal = 0.4; emissiveOut = vec3(1.0, 0.85, 0.6) * uNight * 0.6; result = vec3(0.12, 0.16, 0.2); }
    else {
      // Parapet coping: precast concrete with joints and drip stains.
      rough = 0.9;
      result = vec3(0.6, 0.59, 0.56) * (0.88 + 0.14 * hc_noise(w * 1.3)) * (1.0 - 0.25 * hc_lines(w.x + w.y, 1.2, 0.02) * fine);
    }
  } else if (uv.y < 0.0) {
    rough = 0.9;
    result = base * 0.55 * (0.85 + 0.2 * hc_noise(vBWorld.xz * 2.0 + vBWorld.y));
  } else {
    result = hc_facade(style, base, seed, uv, max(2.4, vBData.y), max(1.0, vBData.z), normalize(vBNormal), rough, metal, emissiveOut, tilt);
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
vec3 hcTilt;
diffuseColor.rgb = hc_building(vColor.rgb, hcRough, hcMetal, hcEmissive, hcTilt);
{
  bool hcRoof = vBData.x > 19.5;
  if (uWet > 0.001) {
    float k = hcRoof ? 1.0 : 0.45;
    diffuseColor.rgb *= 1.0 - 0.3 * uWet * k;
    hcRough = mix(hcRough, min(hcRough, 0.3), uWet * k);
  }
  if (!hcRoof && uNight > 0.001 && vBUv.y < 10.0) {
    float hcLow = 1.0 - smoothstep(1.5, 10.0, vBUv.y);
    hcEmissive += diffuseColor.rgb * ${LAMP_GLSL_COLOR} * hc_lamp(vBWorld.xz) * uNight * 1.6 * hcLow;
  }
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (dot(hcTilt, hcTilt) > 1e-6) normal = normalize(normal + (viewMatrix * vec4(hcTilt, 0.0)).xyz);`,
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
  material.customProgramCacheKey = () => 'hc-building-v3';
  return material;
}
