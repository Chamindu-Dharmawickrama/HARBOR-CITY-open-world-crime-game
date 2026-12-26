import * as THREE from 'three';
import { asFading } from '../../rendering/fading';
import {
  bindWeatherUniforms,
  createSharedUniforms,
  GLSL_NOISE,
  GLSL_WEATHER,
  LAMP_GLSL_COLOR,
  type SharedMaterialUniforms,
} from '../../rendering/materials/glsl';

/** Light element codes baked into the `aLight` vertex attribute of the lights group. */
export const LightCode = {
  head: 0,
  tail: 1,
  reverse: 2,
  indicatorLeft: 3,
  indicatorRight: 4,
  barRed: 5,
  barBlue: 6,
  /** Always-on markers (taxi roof sign, instrument glow, nav lights). */
  marker: 7,
} as const;

/** Per-vehicle light state, written by the vehicle view each frame. */
export interface LightUniforms {
  uHead: { value: number };
  uBrake: { value: number };
  uReverse: { value: number };
  uIndicatorLeft: { value: number };
  uIndicatorRight: { value: number };
  /** Light bar phase 0..1 (0 = off); red and blue alternate. */
  uBar: { value: number };
  uBarOn: { value: number };
  /** 1 where the lamps of a corner are broken: front left, front right, rear left, rear right. */
  uBroken: { value: THREE.Vector4 };
}

/** Per-vehicle paint: colour, how metallic it is, and how dirty the vehicle is. */
export interface PaintUniforms {
  uPaint: { value: THREE.Color };
  uPaintMetal: { value: number };
  uDirt: { value: number };
}

/** A vehicle's own paint material and its uniforms. */
export type VehiclePaint = THREE.MeshPhysicalMaterial & { readonly paintUniforms: PaintUniforms };

/** Shared uniform holder (the city links its weather and lamp uniforms in). */
interface VehicleUniformHolder {
  shared: SharedMaterialUniforms;
}

const SRGB_TO_LINEAR = /* glsl */ `
vec3 hc_srgbToLinear( vec3 c ) {
  return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( vec3( 0.04045 ), c ) );
}`;

/**
 * Crumpled metal: small facets of uneven shape, each tilted its own way, with folds between them. Gives the tilt (in the
 * axes of the vehicle) at `p`, and how near the next fold is (0 … 1).
 */
const GLSL_CRUMPLE = /* glsl */ `
vec3 hc_crumple( vec3 p, out float crease ) {
  p += 0.55 * vec3( hc_noise( p.yz * 1.7 ), hc_noise( p.zx * 1.9 ), hc_noise( p.xy * 1.6 ) );
  vec3 base = floor( p - 0.5 );
  float d1 = 9.0;
  float d2 = 9.0;
  vec3 c1 = base;
  vec3 c2 = base;
  for ( int i = 0; i < 8; i++ ) {
    vec3 cell = base + vec3( float( i & 1 ), float( ( i >> 1 ) & 1 ), float( i >> 2 ) );
    vec3 at = cell + 0.25 + 0.5 * vec3( hc_hash13( cell ), hc_hash13( cell + 17.3 ), hc_hash13( cell + 41.7 ) );
    float d = distance( p, at );
    if ( d < d1 ) {
      d2 = d1;
      c2 = c1;
      d1 = d;
      c1 = cell;
    } else if ( d < d2 ) {
      d2 = d;
      c2 = cell;
    }
  }
  crease = 1.0 - smoothstep( 0.0, 0.3, d2 - d1 );
  vec3 t1 = vec3( hc_hash13( c1 + 5.1 ), hc_hash13( c1 + 23.9 ), hc_hash13( c1 + 61.3 ) );
  vec3 t2 = vec3( hc_hash13( c2 + 5.1 ), hc_hash13( c2 + 23.9 ), hc_hash13( c2 + 61.3 ) );
  return mix( t1, t2, 0.5 * crease ) * 2.0 - 1.0;
}`;

/** Vertex declarations + varyings shared by the vehicle materials (colours are sRGB bytes). */
function patchVertex(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
attribute vec4 aSurf;
varying vec4 vSurf;
varying vec3 vVehWorld;
varying vec3 vVehLocal;
${SRGB_TO_LINEAR}`,
    )
    .replace(
      '#include <color_vertex>',
      `#include <color_vertex>
#ifdef USE_COLOR
vColor.rgb = hc_srgbToLinear( color.rgb );
#endif
vSurf = aSurf;
vVehLocal = position;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
vVehWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
    );
}

/**
 * Vehicle paint and trim (one draw for every opaque part). `aSurf` = (roughness, metalness, clear
 * coat, paint slot): paint-slot parts take the per-vehicle colour and metal flake; everything
 * else keeps its vertex colour. Road grime builds up low on the body; rain makes it glossier;
 * street lamps light it at night. Back faces (seen through the windows or an open door) render
 * as dark interior trim, so the shell needs no inner panels.
 */
export function createPaintMaterial(
  colour = 0xffffff,
  holder: VehicleUniformHolder = { shared: createSharedUniforms() },
  side: THREE.Side = THREE.DoubleSide,
  uniforms?: PaintUniforms,
): VehiclePaint {
  const paint: PaintUniforms = uniforms ?? {
    uPaint: { value: new THREE.Color().setHex(colour, THREE.SRGBColorSpace) },
    uPaintMetal: { value: 0.35 },
    uDirt: { value: 0.2 },
  };
  const material = new THREE.MeshPhysicalMaterial({
    name: 'vehiclePaint',
    vertexColors: true,
    roughness: 0.4,
    metalness: 0.35,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    side,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, paint);
    shader.uniforms['uNight'] = holder.shared.uNight;
    bindWeatherUniforms(shader.uniforms, holder.shared);
    patchVertex(shader);
    // How far a corner has been pushed in (0 … 1). Only dented meshes have it: without it, it reads 0.
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aDent;\nvarying float vDent;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDent = aDent;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uPaint;
uniform float uPaintMetal;
uniform float uDirt;
uniform float uNight;
uniform mat3 normalMatrix;
varying float vDent;
varying vec4 vSurf;
varying vec3 vVehWorld;
varying vec3 vVehLocal;
${GLSL_NOISE}
${GLSL_CRUMPLE}
${GLSL_WEATHER}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Colour alpha carries baked ambient occlusion (cabin, wheel wells), not opacity.
float hcAO = 1.0;
#ifdef USE_COLOR_ALPHA
hcAO = vColor.a;
diffuseColor.a = opacity;
#endif
float hcRough = vSurf.x;
float hcMetal = mix( vSurf.y, uPaintMetal, vSurf.w );
float hcCoat = vSurf.z;
diffuseColor.rgb *= mix( vec3( 1.0 ), uPaint, vSurf.w );
{
  // Road grime: low on the body and the wheels, patchy, washed by rain.
  float hcLow = 1.0 - smoothstep( 0.12, 0.85, vVehLocal.y );
  float hcPatch = hc_fbm( vVehLocal.xz * 2.7 + vVehLocal.y * 3.1 );
  float hcGrime = clamp( uDirt * hcLow * ( 0.35 + 1.1 * hcPatch ), 0.0, 1.0 ) * ( 1.0 - 0.5 * uWet ) * ( 1.0 - vSurf.y * 0.6 );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.11, 0.09 ), hcGrime * 0.6 );
  hcRough = mix( hcRough, 0.92, hcGrime * 0.7 );
  hcCoat *= 1.0 - hcGrime * 0.8;
  if ( uWet > 0.001 ) hcRough = mix( hcRough, hcRough * 0.45, uWet );
}
vec3 hcTilt = vec3( 0.0 );
if ( vDent > 0.02 ) {
  // Creased sheet metal, and the paint scraped off where it was hit hardest: first to the primer, then bare.
  float hcCrease;
  hcTilt = hc_crumple( vVehLocal * vec3( 5.0, 7.5, 5.5 ), hcCrease ) * 0.5 * smoothstep( 0.0, 0.5, vDent );
  // Scratches run along the road and up and down, in patches.
  float hcPatchy = hc_fbm( vVehLocal.xz * 4.0 + vVehLocal.y * vec2( 5.0, 3.0 ) );
  float hcStreaks = hc_noise( vec2( ( vVehLocal.x + vVehLocal.z ) * 6.0, vVehLocal.y * 70.0 ) );
  float hcWorn = 0.75 * vDent + 1.3 * ( hcPatchy - 0.47 ) + 0.35 * ( hcStreaks - 0.5 );
  float hcScraped = smoothstep( 0.66, 0.84, hcWorn ) * vSurf.w;
  float hcBare = smoothstep( 0.85, 1.05, hcWorn ) * vSurf.w;
  diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.1, 0.1, 0.105 ), vec3( 0.23, 0.23, 0.24 ), hcBare ), hcScraped * 0.85 );
  hcRough = mix( hcRough, mix( 0.8, 0.45, hcBare ), hcScraped );
  hcMetal = mix( hcMetal, hcBare * 0.8, hcScraped );
  hcCoat *= 1.0 - hcScraped;
  hcAO *= 1.0 - 0.25 * hcCrease * hcCrease * smoothstep( 0.1, 0.6, vDent );
}
if ( !gl_FrontFacing ) {
  diffuseColor.rgb = vec3( 0.028, 0.028, 0.03 );
  hcRough = 0.92;
  hcMetal = 0.0;
  hcCoat = 0.0;
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = normalize( normal + normalMatrix * hcTilt );`,
      )
      .replace(
        '#include <clearcoat_normal_fragment_begin>',
        `#include <clearcoat_normal_fragment_begin>
#ifdef USE_CLEARCOAT
clearcoatNormal = normal;
#endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = max( hcRough, 0.04 );`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = hcMetal;`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoat *= hcCoat;
#endif`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
reflectedLight.indirectDiffuse *= hcAO;
reflectedLight.indirectSpecular *= hcAO;
#ifdef USE_CLEARCOAT
clearcoatSpecularIndirect *= hcAO;
#endif
if ( uNight > 0.001 && gl_FrontFacing ) {
  float hcUp = saturate( dot( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) * 0.5 + 0.6 );
  reflectedLight.indirectDiffuse += diffuseColor.rgb * ${LAMP_GLSL_COLOR} * hc_lamp( vVehWorld.xz ) * uNight * 1.4 * hcUp * hcAO;
}`,
      );
  };
  material.customProgramCacheKey = () => 'vehicle-paint-v4';
  return Object.assign(material, { paintUniforms: paint });
}

/**
 * Window glass: see-through (opacity per vertex, `aSurf.w`) and more reflective toward grazing
 * angles; reflections are added at full strength (premultiplied output) over the interior.
 * Cracked glass is milky, rougher and shows a crack web.
 */
export function createGlassMaterial(cracked = false): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: cracked ? 'vehicleGlassCracked' : 'vehicleGlass',
    vertexColors: true,
    roughness: cracked ? 0.45 : 0.04,
    metalness: 0,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    patchVertex(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vSurf;
varying vec3 vVehWorld;
varying vec3 vVehLocal;
${GLSL_NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float hcCrack = 0.0;
${
  cracked
    ? `{
  vec2 hcP = vVehLocal.zy * 9.0 + vVehLocal.x * 5.0;
  float hcN = hc_noise( hcP ) + 0.5 * hc_noise( hcP * 2.3 );
  hcCrack = 1.0 - smoothstep( 0.0, 0.05, abs( fract( hcN * 3.0 ) - 0.5 ) );
  diffuseColor.rgb = mix( vec3( 0.55, 0.6, 0.62 ), vec3( 0.92 ), hcCrack );
}`
    : ''
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = ${cracked ? 'mix( 0.35, 0.8, hcCrack )' : 'max( vSurf.x, 0.03 )'};`,
      )
      .replace(
        '#include <opaque_fragment>',
        `float hcFresnel = pow( 1.0 - saturate( abs( dot( geometryNormal, geometryViewDir ) ) ), 4.0 );
float hcAlpha = ${cracked ? 'max( 0.78, vSurf.w ) + 0.2 * hcCrack' : 'vSurf.w'};
hcAlpha = clamp( mix( hcAlpha, 1.0, hcFresnel * 0.85 ), 0.0, 1.0 );
// Laminated glass over a dark cabin: the sky reflection is what the eye reads, so it is
// weighted up (and more at grazing angles); the tint darkens what shows through.
vec3 hcOut = ( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse ) * hcAlpha
  + reflectedLight.directSpecular + reflectedLight.indirectSpecular * ( 1.8 + 2.5 * hcFresnel ) + totalEmissiveRadiance;
gl_FragColor = vec4( hcOut, hcAlpha );`,
      )
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  material.customProgramCacheKey = () => (cracked ? 'vehicle-glass-cracked-v3' : 'vehicle-glass-v3');
  return material;
}

/** Opaque dark glass for far vehicles (no interior behind it). */
export function createFarGlassMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: 'vehicleGlassFar',
    vertexColors: true,
    roughness: 0.06,
    metalness: 0.4,
  });
  material.onBeforeCompile = (shader) => patchVertex(shader);
  material.customProgramCacheKey = () => 'vehicle-glass-far-v2';
  return material;
}

/** Burnt-out wreck look (replaces paint and lights). */
export function createBurntMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    name: 'vehicleBurnt',
    color: 0x1b1816,
    roughness: 0.95,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });
}

/**
 * Emissive lights driven by per-vehicle uniforms: every lamp carries its code in `aLight`, so
 * head/brake/reverse/indicator/light-bar states cost one draw call and no extra geometry.
 */
export function createLightMaterial(like?: LightUniforms): {
  material: THREE.MeshStandardMaterial;
  uniforms: LightUniforms;
} {
  const uniforms: LightUniforms = like ?? {
    uHead: { value: 0 },
    uBrake: { value: 0 },
    uReverse: { value: 0 },
    uIndicatorLeft: { value: 0 },
    uIndicatorRight: { value: 0 },
    uBar: { value: 0 },
    uBarOn: { value: 0 },
    // (Without numbers its fourth one is 1.)
    uBroken: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const material = new THREE.MeshStandardMaterial({
    name: 'vehicleLights',
    vertexColors: true,
    roughness: 0.12,
    metalness: 0,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchVertex(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLight;\nvarying float vLight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLight = aLight;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vLight;
varying vec3 vVehLocal;
uniform vec4 uBroken;
uniform float uHead; uniform float uBrake; uniform float uReverse;
uniform float uIndicatorLeft; uniform float uIndicatorRight; uniform float uBar; uniform float uBarOn;
float lightLevel(float code) {
  if (code < 0.5) return 0.12 + 3.2 * uHead;
  if (code < 1.5) return 0.2 + 1.1 * uHead + 3.2 * uBrake;
  if (code < 2.5) return 0.04 + 3.0 * uReverse;
  if (code < 3.5) return 0.06 + 3.5 * uIndicatorLeft;
  if (code < 4.5) return 0.06 + 3.5 * uIndicatorRight;
  if (code < 5.5) return 0.08 + 5.0 * uBarOn * step(0.5, fract(uBar));
  if (code < 6.5) return 0.08 + 5.0 * uBarOn * (1.0 - step(0.5, fract(uBar)));
  return 1.2;
}
/** 1 in a broken lamp: dark, dull remains. The light bar and the markers are not at the corners. */
float brokenLamp() {
  if (vLight > 4.5) return 0.0;
  vec2 side = vVehLocal.z > 0.0 ? uBroken.xy : uBroken.zw;
  return vVehLocal.x > 0.0 ? side.x : side.y;
}`,
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\nfloat hcBroken = brokenLamp();\ndiffuseColor.rgb *= 1.0 - 0.88 * hcBroken;',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.9, hcBroken );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * lightLevel(vLight) * (1.0 - hcBroken);',
      );
  };
  material.customProgramCacheKey = () => 'vehicle-lights-v3';
  return { material, uniforms };
}

/** Shared materials for every vehicle view (paint is per vehicle: see `createPaint`). */
export interface VehicleMaterials {
  /** Single-material shadow proxy (depth only). */
  paint: THREE.Material;
  glass: THREE.Material;
  farGlass: THREE.Material;
  crackedGlass: THREE.Material;
  burnt: THREE.Material;
  hidden: THREE.Material;
  /**
   * A vehicle's own paint material (colour, metal flake and grime are per vehicle). Pass the near
   * paint for a twin with its uniforms: single-sided for the far shell (no interior to show), two-sided for a part
   * that has come off.
   */
  createPaint(colour: number, shareWith?: VehiclePaint, side?: THREE.Side): VehiclePaint;
  /** Paint, glass and lights of the far shell for a vehicle that is just appearing (its own; dispose them). */
  createFading(paint: VehiclePaint, lights: LightUniforms): THREE.Material[];
  /** Points every vehicle paint at the city's weather and lamp uniforms. */
  link(shared: SharedMaterialUniforms): void;
}

export function createVehicleMaterials(): VehicleMaterials {
  const holder: VehicleUniformHolder = { shared: createSharedUniforms() };
  const live = new Set<THREE.Material>();
  return {
    paint: new THREE.MeshStandardMaterial({ name: 'vehicleShadow' }),
    glass: createGlassMaterial(),
    farGlass: createFarGlassMaterial(),
    crackedGlass: createGlassMaterial(true),
    burnt: createBurntMaterial(),
    hidden: new THREE.MeshBasicMaterial({ visible: false }),
    createPaint(colour, shareWith, side = THREE.FrontSide) {
      const m = shareWith
        ? createPaintMaterial(colour, holder, side, shareWith.paintUniforms)
        : createPaintMaterial(colour, holder);
      live.add(m);
      m.addEventListener('dispose', () => live.delete(m));
      return m;
    },
    createFading(paint, lights) {
      return [
        asFading(this.createPaint(0, paint)),
        asFading(createFarGlassMaterial()),
        asFading(createLightMaterial(lights).material),
      ];
    },
    link(shared) {
      if (holder.shared === shared) return;
      holder.shared = shared;
      for (const m of live) m.needsUpdate = true;
    },
  };
}
