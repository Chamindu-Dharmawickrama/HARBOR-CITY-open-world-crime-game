import * as THREE from 'three';

/**
 * Street-lamp light baked once into a top-down map of the city: every lamp adds a soft pool
 * (smooth falloff to its radius) to a single-channel texture, 2 m per texel. Ground and low
 * walls sample it and glow by it at night, so a whole city of lamps costs one texture fetch and
 * no lights or extra draws.
 */
export interface LampLight {
  x: number;
  z: number;
  /** Pool radius (m). */
  radius: number;
  /** Peak brightness 0..1. */
  strength: number;
}

export interface LightMapBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface LightMap {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** (minX, minZ, 1 / sizeX, 1 / sizeZ) for the shader lookup. */
  readonly transform: THREE.Vector4;
  readonly texture: THREE.DataTexture;
}

export const LIGHT_MAP = {
  /** Metres per texel. */
  cell: 2,
} as const;

/** Bakes the pools (pure apart from the texture wrapper). */
export function bakeLightMap(
  lamps: readonly LampLight[],
  bounds: LightMapBounds,
  cell: number = LIGHT_MAP.cell,
): LightMap {
  const width = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cell));
  const height = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / cell));
  const acc = new Float32Array(width * height);
  for (const l of lamps) {
    const cx = (l.x - bounds.minX) / cell - 0.5;
    const cz = (l.z - bounds.minZ) / cell - 0.5;
    const r = l.radius / cell;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const z0 = Math.max(0, Math.floor(cz - r));
    const z1 = Math.min(height - 1, Math.ceil(cz + r));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const d2 = ((x - cx) * (x - cx) + (z - cz) * (z - cz)) / (r * r);
        if (d2 >= 1) continue;
        const f = 1 - d2;
        acc[z * width + x] += l.strength * f * f;
      }
    }
  }
  const data = new Uint8Array(width * height);
  for (let i = 0; i < acc.length; i++) data[i] = Math.round(255 * Math.min(1, acc[i]));
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  const transform = new THREE.Vector4(bounds.minX, bounds.minZ, 1 / (width * cell), 1 / (height * cell));
  return { data, width, height, transform, texture };
}

/** Brightness 0..1 at a world point (nearest texel; for tests and probes). */
export function sampleLightMap(map: LightMap, x: number, z: number): number {
  const u = Math.floor((x - map.transform.x) * map.transform.z * map.width);
  const v = Math.floor((z - map.transform.y) * map.transform.w * map.height);
  if (u < 0 || v < 0 || u >= map.width || v >= map.height) return 0;
  return map.data[v * map.width + u] / 255;
}
