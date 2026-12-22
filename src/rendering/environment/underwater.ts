import * as THREE from 'three';
import type { SkyState } from './sky-model';

/**
 * How the harbour looks from below its surface: murky green-blue water that swallows the city
 * within a couple of dozen metres (red light first), darker the deeper the eye, lit by what the
 * sky gives; the surface seen from below (Snell's window with the sky in it, the deep water
 * mirrored around it) and caustics on the bed by day.
 */
export const UNDERWATER = {
  /** Extinction (1/m) of the harbour water, and what rain and storms stir into it. */
  extinction: 0.11,
  turbidity: 0.07,
  /** Colour of the water lit by a clear noon sky (linear). */
  tint: new THREE.Color(0.028, 0.15, 0.16),
  /** Light lost per metre of depth (the eye's, for the water colour). */
  depthFalloff: 0.075,
  /** Extinction per channel relative to the mean (red is absorbed first, blue-green carries). */
  channels: [1.6, 0.9, 0.7],
  /** Light lost per metre of depth of what is seen (the bed is darker than a pile near the top). */
  seenFalloff: 0.06,
  /** Never fully black: the city glows on the water at night. */
  minLight: 0.035,
  /** Key light at noon and hemisphere intensity by day (the sky model's values: light = 1). */
  noonKey: 3.1,
  dayHemi: 0.63,
} as const;

export interface UnderwaterLook {
  /** Fog: extinction (1/m) and the colour of the water in front of distant things. */
  extinction: number;
  readonly color: THREE.Color;
  /** The surface from below: sky in Snell's window, deep water reflected outside it. */
  readonly surfaceSky: THREE.Color;
  readonly surfaceDeep: THREE.Color;
  /** Caustics on the bed 0..1 (sunlight through the waves). */
  caustics: number;
  /** Light reaching the eye's depth 0..1 (the sky's light × the depth). */
  light: number;
}

export function createUnderwaterLook(): UnderwaterLook {
  return {
    extinction: UNDERWATER.extinction,
    color: new THREE.Color(),
    surfaceSky: new THREE.Color(),
    surfaceDeep: new THREE.Color(),
    caustics: 0,
    light: 0,
  };
}

/**
 * The underwater look for an eye `depth` m below the surface, under `sky`, with `rain` 0..1
 * (rain and storm stir the water up). Allocation-free: fills `out`.
 */
export function evaluateUnderwater(
  sky: SkyState,
  depth: number,
  rain: number,
  out: UnderwaterLook,
): UnderwaterLook {
  const key = Math.min(1, Math.max(0, sky.keyIntensity / UNDERWATER.noonKey));
  const hemi = Math.min(1, Math.max(0, sky.hemiIntensity / UNDERWATER.dayHemi));
  const daylight = sky.moonKey ? hemi * 0.25 : key * 0.7 + hemi * 0.3;
  const sky01 = Math.max(UNDERWATER.minLight, daylight);
  const light = sky01 * Math.exp(-UNDERWATER.depthFalloff * Math.max(0, depth));
  out.light = light;
  out.extinction = UNDERWATER.extinction + UNDERWATER.turbidity * Math.min(1, Math.max(0, rain));
  // Murkier water also looks greyer.
  out.color.copy(UNDERWATER.tint).multiplyScalar(light);
  const grey = Math.min(1, Math.max(0, rain)) * 0.25;
  const l = (out.color.r + out.color.g + out.color.b) / 3;
  out.color.r += (l - out.color.r) * grey;
  out.color.g += (l - out.color.g) * grey;
  out.color.b += (l - out.color.b) * grey;
  // Snell's window: the sky, bent and dimmed by the waves; around it the water below, mirrored.
  out.surfaceSky.copy(sky.zenith).lerp(sky.horizon, 0.35).multiplyScalar(0.9).add(out.color);
  out.surfaceDeep.copy(out.color).multiplyScalar(0.7);
  out.caustics = sky.moonKey ? 0 : key * (1 - 0.8 * Math.min(1, Math.max(0, rain)));
  return out;
}

/** Share (0..1) of an object's colour that reaches the eye through `distance` m of water, per channel 0..2. */
export function underwaterTransmittance(extinction: number, distance: number, channel = 1): number {
  return Math.exp(-extinction * UNDERWATER.channels[channel] * distance);
}
