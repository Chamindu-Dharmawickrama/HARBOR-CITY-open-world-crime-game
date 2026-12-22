import * as THREE from 'three';
import { UNDERWATER } from './underwater';

/**
 * Height fog for every material that uses scene fog: the fog chunks are replaced once, at boot,
 * before anything compiles. Extinction falls off exponentially with altitude above the sea, and
 * the optical depth is integrated along the view ray (so looking down from a rooftop sees less
 * fog than looking along the street). A distance fade toward the draw distance hides the
 * streaming edge.
 *
 * The scene fog is a `HeightFog` (a `THREE.Fog`): its `near` carries the sea-level extinction
 * (1/m) and its `far` the draw-distance edge (m), so no material needs extra uniforms.
 *
 * Under water (`far` < 0, see `HeightFog.underwater`) the same uniforms drive water instead:
 * `near` is the water's extinction, absorbed per channel (red first), the fog colour is the lit
 * water, brighter looking up than down, and what is seen darkens with its own depth.
 */
export const HEIGHT_FOG = {
  /** Extinction halves every ~43 m of altitude. */
  falloff: 0.016,
  /** The edge fade starts at this fraction of the draw distance. */
  edgeStart: 0.62,
} as const;

export class HeightFog extends THREE.Fog {
  constructor(color: THREE.ColorRepresentation, density: number, edge: number) {
    super(color, density, edge);
  }

  /** Extinction at sea level (1/m). */
  get density(): number {
    return this.near;
  }

  set density(value: number) {
    this.near = value;
  }

  /** Draw-distance edge (m). */
  get edge(): number {
    return this.far;
  }

  set edge(value: number) {
    this.far = value;
  }

  /** Switches the fog to water (extinction `density`, colour `color`): a negative edge flags it. */
  underwater(on: boolean, edge: number): void {
    this.far = on ? -1 : edge;
  }

  get isUnderwater(): boolean {
    return this.far < 0;
  }
}

/** Fog amount (0..1) for a ray of `distance` m rising `rise` m from a camera at `cameraY` (for tests). */
export function heightFogAmount(density: number, cameraY: number, distance: number, rise: number): number {
  const k = Math.max(-40, Math.min(40, HEIGHT_FOG.falloff * rise));
  const path = Math.abs(k) > 1e-4 ? (1 - Math.exp(-k)) / k : 1 - 0.5 * k;
  const depth = density * Math.exp(-HEIGHT_FOG.falloff * Math.max(cameraY, -20)) * distance * path;
  return 1 - Math.exp(-depth);
}

const f = (n: number): string => n.toFixed(4);

let installed = false;

/** Replaces the fog chunks (idempotent). Call before the first material compiles. */
export function installHeightFog(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  chunks['fog_pars_vertex'] = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogRay;
#endif`;
  chunks['fog_vertex'] = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // Camera-to-vertex vector in world space (view rotation transposed).
  vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif`;
  chunks['fog_pars_fragment'] = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogRay;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
  const [cr, cg, cb] = UNDERWATER.channels;
  chunks['fog_fragment'] = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  #else
  if ( fogFar < 0.0 ) {
    // Under water: fogNear = extinction (1/m), fogColor = the lit water.
    float hcDist = length( vFogRay );
    vec3 hcTrans = exp( - fogNear * hcDist * vec3( ${f(cr)}, ${f(cg)}, ${f(cb)} ) );
    float hcSeen = max( 0.0, - ( cameraPosition.y + vFogRay.y ) );
    float hcUp = vFogRay.y / max( hcDist, 1e-3 );
    vec3 hcWater = fogColor * ( 0.55 + 0.45 * smoothstep( -0.7, 0.9, hcUp ) );
    gl_FragColor.rgb = gl_FragColor.rgb * hcTrans * exp( - ${f(UNDERWATER.seenFalloff)} * hcSeen ) + hcWater * ( 1.0 - hcTrans );
  } else {
    // fogNear: extinction at sea level (1/m); fogFar: draw-distance edge (m).
    float hcFogK = clamp( ${f(HEIGHT_FOG.falloff)} * vFogRay.y, -40.0, 40.0 );
    float hcFogPath = abs( hcFogK ) > 1e-4 ? ( 1.0 - exp( - hcFogK ) ) / hcFogK : 1.0 - 0.5 * hcFogK;
    float hcFogDepth = fogNear * exp( - ${f(HEIGHT_FOG.falloff)} * max( cameraPosition.y, -20.0 ) ) * length( vFogRay ) * hcFogPath;
    float fogFactor = max( 1.0 - exp( - hcFogDepth ), smoothstep( fogFar * ${f(HEIGHT_FOG.edgeStart)}, fogFar, vFogDepth ) );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  }
  #endif
#endif`;
}
