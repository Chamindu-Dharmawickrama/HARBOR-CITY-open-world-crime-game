import * as THREE from 'three';
import { asFading } from '../fading';
import {
  bindWeatherUniforms,
  createSharedUniforms,
  GLSL_NOISE,
  GLSL_WEATHER,
  LAMP_GLSL_COLOR,
  type SharedMaterialUniforms,
} from './glsl';

/** The diffuse line of three's RE_Direct_Physical that the character shading replaces. */
export const DIRECT_DIFFUSE_LINE = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';

/**
 * Direct light on characters: skin wraps light past the terminator with a red tint (light
 * scattered under the skin); cloth gets a soft sheen at grazing angles (fibres catch light).
 * vCharSurf = (roughness, skin, sheen, occlusion).
 */
const CHARACTER_DIRECT = /* glsl */ `
  float hcNL = dot( geometryNormal, directLight.direction );
  vec3 hcWrap = vec3( 0.5, 0.26, 0.18 ) * vCharSurf.y;
  vec3 hcSkinNL = clamp( ( vec3( hcNL ) + hcWrap ) / ( 1.0 + hcWrap ), 0.0, 1.0 ) / ( 1.0 + 0.35 * hcWrap );
  vec3 hcIrradiance = mix( irradiance, hcSkinNL * directLight.color, vCharSurf.y );
  float hcRim = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 4.0 );
  vec3 hcSheen = vCharSurf.z * 0.4 * hcRim * saturate( hcNL * 0.5 + 0.5 ) * directLight.color * material.diffuseColor;
  reflectedLight.directDiffuse += hcIrradiance * diffuseBRDF * ( 1.0 - F ) + hcSheen;
`;

/**
 * Fill light on people's faces in cutscenes, from the camera (0: none): a low sun behind someone
 * would leave their face in the dark. One value for every character material.
 */
export const characterFill: { value: number } = { value: 0 };

/** Uniform holder: lamp light and night amount (linked to the city's shared uniforms). */
interface CharacterUniforms {
  shared: SharedMaterialUniforms;
  /** The material and its fading copies. */
  readonly users: THREE.Material[];
}

/**
 * Shared material for every character. Vertex attributes carry the look: `color` (sRGB u8),
 * `aSurf` (roughness, skin, cloth sheen, baked ambient occlusion). Extends MeshStandardMaterial
 * (keeps shadows, fog and the light setup): per-vertex roughness, wrapped skin diffuse, cloth
 * sheen, occlusion on indirect light, and street-lamp light at night from the baked lamp map.
 */
export function createCharacterMaterial(shared?: SharedMaterialUniforms): THREE.MeshStandardMaterial {
  return characterMaterial({ shared: shared ?? createSharedUniforms(), users: [] });
}

/** The same look for somebody who is just appearing: `opacity` says how much of them is there. */
export function createFadingCharacterMaterial(like: THREE.Material): THREE.MeshStandardMaterial {
  return asFading(characterMaterial(like.userData['characterUniforms'] as CharacterUniforms));
}

function characterMaterial(holder: CharacterUniforms): THREE.MeshStandardMaterial {
  const physical = THREE.ShaderChunk.lights_physical_pars_fragment;
  if (!physical.includes(DIRECT_DIFFUSE_LINE))
    throw new Error('character material: three lighting chunk changed');
  const material = new THREE.MeshStandardMaterial({
    name: 'character',
    vertexColors: true,
    roughness: 0.8,
    metalness: 0,
  });
  material.userData['characterUniforms'] = holder;
  holder.users.push(material);
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uNight'] = holder.shared.uNight;
    shader.uniforms['uFill'] = characterFill;
    bindWeatherUniforms(shader.uniforms, holder.shared);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aSurf;
varying vec4 vCharSurf;
varying vec3 vCharWorld;
vec3 hc_srgbToLinear( vec3 c ) {
  return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( vec3( 0.04045 ), c ) );
}`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
vColor.rgb = hc_srgbToLinear( color.rgb );
vCharSurf = aSurf;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vCharWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNight;
uniform float uFill;
varying vec4 vCharSurf;
varying vec3 vCharWorld;
${GLSL_NOISE}
${GLSL_WEATHER}`,
      )
      .replace(
        '#include <lights_physical_pars_fragment>',
        physical.replace(DIRECT_DIFFUSE_LINE, CHARACTER_DIRECT),
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max( vCharSurf.x, 0.04 );')
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
{
  float hcAo = vCharSurf.w;
  reflectedLight.indirectDiffuse *= hcAo;
  reflectedLight.indirectSpecular *= hcAo * hcAo;
  // Cutscene fill: a soft light beside the camera, dimmer at night.
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * ( 1.0 - 0.8 * uNight ) * hcAo
    * ( 0.3 + 0.7 * saturate( dot( normal, geometryViewDir ) ) );
  // Street lamps light people from above at night.
  if ( uNight > 0.001 ) {
    float hcUp = saturate( dot( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) * 0.5 + 0.6 );
    reflectedLight.indirectDiffuse += diffuseColor.rgb * ${LAMP_GLSL_COLOR} * hc_lamp( vCharWorld.xz ) * uNight * 1.6 * hcUp * hcAo;
  }
}`,
      );
  };
  material.customProgramCacheKey = () => 'character-v3';
  return material;
}

/** Points a character material at the city's shared uniforms (lamp light, night amount). */
export function linkCharacterMaterial(material: THREE.Material, shared: SharedMaterialUniforms): void {
  const holder = material.userData['characterUniforms'] as CharacterUniforms | undefined;
  if (!holder || holder.shared === shared) return;
  holder.shared = shared;
  for (const user of holder.users) user.needsUpdate = true;
}
