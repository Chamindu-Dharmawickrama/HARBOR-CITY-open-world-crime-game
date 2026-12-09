import * as THREE from 'three';

/**
 * Height fog for every material that uses scene fog: the fog chunks are replaced once, at boot,
 * before anything compiles. Extinction falls off exponentially with altitude above the sea, and
 * the optical depth is integrated along the view ray (so looking down from a rooftop sees less
 * fog than looking along the street). A distance fade toward the draw distance hides the
 * streaming edge.
 *
 * The scene fog is a `HeightFog` (a `THREE.Fog`): its `near` carries the sea-level extinction
 * (1/m) and its `far` the draw-distance edge (m), so no material needs extra uniforms.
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
  chunks['fog_fragment'] = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    // fogNear: extinction at sea level (1/m); fogFar: draw-distance edge (m).
    float hcFogK = clamp( ${f(HEIGHT_FOG.falloff)} * vFogRay.y, -40.0, 40.0 );
    float hcFogPath = abs( hcFogK ) > 1e-4 ? ( 1.0 - exp( - hcFogK ) ) / hcFogK : 1.0 - 0.5 * hcFogK;
    float hcFogDepth = fogNear * exp( - ${f(HEIGHT_FOG.falloff)} * max( cameraPosition.y, -20.0 ) ) * length( vFogRay ) * hcFogPath;
    float fogFactor = max( 1.0 - exp( - hcFogDepth ), smoothstep( fogFar * ${f(HEIGHT_FOG.edgeStart)}, fogFar, vFogDepth ) );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;
}
