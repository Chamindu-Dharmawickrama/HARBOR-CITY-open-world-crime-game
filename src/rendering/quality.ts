export const QUALITY_PRESET_NAMES = ['low', 'medium', 'high'] as const;
export type QualityPresetName = (typeof QUALITY_PRESET_NAMES)[number];

/** Graphics settings driven by the quality preset. Fields are added as features land. */
export interface QualitySettings {
  readonly name: QualityPresetName;
  /** Multiplier on the device pixel ratio (below 1 renders at reduced resolution). */
  readonly renderScale: number;
  /** Upper bound on the device pixel ratio before renderScale is applied. */
  readonly maxPixelRatio: number;
  /** SMAA anti-aliasing in the post pipeline (the canvas itself has no MSAA). */
  readonly smaa: boolean;
  readonly shadows: boolean;
  /** Shadow map size per cascade (the sun casts two blended cascades). */
  readonly shadowMapSize: number;
  /** How far from the camera the sun casts shadows, metres. */
  readonly shadowDistance: number;
  /** Screen-space ambient occlusion (N8AO): off, half or full resolution. */
  readonly ssao: 'off' | 'half' | 'full';
  /** Bloom from emissive surfaces brighter than 1 (night windows, neon, lamps). */
  readonly bloom: boolean;
  /** Screen-space reflections on wet ground (others use the environment map). */
  readonly ssr: boolean;
  /** Rain streaks around the camera at full rain. */
  readonly rainDrops: number;
  /** Cube face size of the sky environment map. */
  readonly envSize: number;
  /** Camera far plane and fog end, metres. */
  readonly drawDistance: number;
  /** Radius of full-detail world streaming (meshes + colliders), metres. */
  readonly nearRing: number;
  /** Street furniture draw distance, metres. */
  readonly propDistance: number;
  /** Hard caps on pedestrians and traffic vehicles around the camera. */
  readonly maxPedestrians: number;
  readonly maxTraffic: number;
  /** People within this distance of the camera draw their detailed mesh, metres. */
  readonly characterDetail: number;
  /** Vehicles within this distance of the camera draw their detailed mesh (interior, brakes), metres. */
  readonly vehicleDetail: number;
  /**
   * Fine surface shading: rooms behind windows, crack networks, road patches and manholes (the
   * costliest parts of the facade and ground shaders).
   */
  readonly surfaceDetail: boolean;
}

export const QUALITY_PRESETS: Readonly<Record<QualityPresetName, QualitySettings>> = {
  low: {
    name: 'low',
    renderScale: 0.75,
    maxPixelRatio: 1,
    smaa: false,
    shadows: true,
    shadowMapSize: 1024,
    shadowDistance: 110,
    ssao: 'off',
    bloom: true,
    ssr: false,
    rainDrops: 5000,
    envSize: 32,
    drawDistance: 500,
    nearRing: 160,
    propDistance: 140,
    maxPedestrians: 24,
    maxTraffic: 16,
    characterDetail: 16,
    vehicleDetail: 20,
    surfaceDetail: false,
  },
  medium: {
    name: 'medium',
    renderScale: 1,
    maxPixelRatio: 1.25,
    smaa: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowDistance: 200,
    ssao: 'half',
    bloom: true,
    ssr: false,
    rainDrops: 10000,
    envSize: 64,
    drawDistance: 800,
    nearRing: 220,
    propDistance: 220,
    maxPedestrians: 48,
    maxTraffic: 30,
    characterDetail: 24,
    vehicleDetail: 30,
    surfaceDetail: true,
  },
  high: {
    name: 'high',
    renderScale: 1,
    maxPixelRatio: 2,
    smaa: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowDistance: 320,
    ssao: 'full',
    bloom: true,
    ssr: true,
    rainDrops: 16000,
    envSize: 64,
    drawDistance: 1200,
    nearRing: 260,
    propDistance: 300,
    maxPedestrians: 80,
    maxTraffic: 45,
    characterDetail: 34,
    vehicleDetail: 42,
    surfaceDetail: true,
  },
};

export function isQualityPresetName(value: string): value is QualityPresetName {
  return (QUALITY_PRESET_NAMES as readonly string[]).includes(value);
}

export function getQuality(name: QualityPresetName): QualitySettings {
  return QUALITY_PRESETS[name];
}

/** Effective drawing-buffer pixel ratio for a device pixel ratio under the given settings. */
export function effectivePixelRatio(devicePixelRatio: number, quality: QualitySettings): number {
  return Math.min(devicePixelRatio, quality.maxPixelRatio) * quality.renderScale;
}

/**
 * A preset with the player's graphics multipliers: resolution scale (on the preset's render
 * scale) and view distance (draw and street-furniture distance; the full-detail ring, which
 * also bounds physics and AI work, keeps the preset's value).
 */
export function scaleQuality(
  base: QualitySettings,
  resolutionScale: number,
  viewDistance: number,
): QualitySettings {
  if (resolutionScale === 1 && viewDistance === 1) return base;
  return {
    ...base,
    renderScale: base.renderScale * resolutionScale,
    drawDistance: Math.round(base.drawDistance * viewDistance),
    propDistance: Math.round(base.propDistance * viewDistance),
    characterDetail: Math.round(base.characterDetail * viewDistance),
    vehicleDetail: Math.round(base.vehicleDetail * viewDistance),
  };
}
