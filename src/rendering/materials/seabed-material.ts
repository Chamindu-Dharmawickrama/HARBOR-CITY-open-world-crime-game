import * as THREE from 'three';
import { GLSL_NOISE, type SharedMaterialUniforms } from './glsl';

/** What changes the bed's look: caustics 0..1 (sunlight focused by the waves overhead). */
export interface SeabedLook {
  readonly uCaustics: { value: number };
}

/**
 * The harbour bed: silty sand with wave ripples, darker mud patches and scattered stones, and
 * caustics drifting over it by day. Seen only from under the water (the surface is opaque).
 */
export function createSeabedMaterial(shared: SharedMaterialUniforms): {
  material: THREE.MeshStandardMaterial;
  look: SeabedLook;
} {
  const look: SeabedLook = { uCaustics: { value: 0 } };
  const material = new THREE.MeshStandardMaterial({
    name: 'seabed',
    color: 0x6f6650,
    roughness: 1,
    metalness: 0,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = shared.uTime;
    shader.uniforms['uCaustics'] = look.uCaustics;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBedWorld;`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvBedWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform float uCaustics;
varying vec3 vBedWorld;
${GLSL_NOISE}
// Bright threads where the wave-bent sunlight focuses: ridges of a warped noise.
float hc_caustic(vec2 p, float t) {
  float a = hc_noise(p * 0.8 + vec2(t * 0.31, t * 0.17));
  float b = hc_noise(p * 1.45 - vec2(t * 0.22, -t * 0.27) + a * 1.7);
  float r = 1.0 - abs(b * 2.0 - 1.0);
  return pow(r, 7.0);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec2 p = vBedWorld.xz;
  float silt = hc_fbm(p * 0.045);
  float ripple = 0.5 + 0.5 * sin(dot(p, vec2(0.83, 0.56)) * 3.1 + hc_noise(p * 0.3) * 4.0);
  float stones = smoothstep(0.78, 0.84, hc_noise(p * 0.9)) * smoothstep(0.4, 0.7, hc_noise(p * 0.07));
  vec3 bed = diffuseColor.rgb * (0.78 + 0.22 * ripple) * mix(1.0, 0.55, smoothstep(0.45, 0.8, silt));
  diffuseColor.rgb = mix(bed, vec3(0.16, 0.16, 0.15), stones * 0.7);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (uCaustics > 0.001) {
  vec2 p = vBedWorld.xz;
  float c = hc_caustic(p, uTime) * 0.65 + hc_caustic(p * 1.9 + 7.3, uTime * 1.3) * 0.35;
  totalEmissiveRadiance += diffuseColor.rgb * c * uCaustics * 1.4;
}`,
      );
  };
  material.customProgramCacheKey = () => 'hc-seabed-v1';
  return { material, look };
}

/** A flat bed at `y` covering the rectangle (one quad, facing up, shadows received). */
export function createSeabedMesh(
  material: THREE.Material,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  y: number,
): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set((minX + maxX) / 2, y, (minZ + maxZ) / 2);
  mesh.receiveShadow = true;
  mesh.name = 'seabed';
  return mesh;
}
