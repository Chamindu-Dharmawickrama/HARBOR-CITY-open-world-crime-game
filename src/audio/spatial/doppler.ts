/** Speed of sound in air at about 20 °C (m/s). */
export const SPEED_OF_SOUND = 343;

/** Doppler ratios are clamped to this range (a source near the speed of sound would blow up). */
export const DOPPLER_LIMITS = { min: 0.5, max: 2 } as const;

/**
 * Pitch ratio heard by the listener: f' / f = (c + vL) / (c − vS).
 *
 * @param sourceToward   source velocity component toward the listener (m/s, + = approaching)
 * @param listenerToward listener velocity component toward the source (m/s, + = approaching)
 */
export function dopplerRatio(sourceToward: number, listenerToward: number, c = SPEED_OF_SOUND): number {
  const denominator = Math.max(c * 0.25, c - sourceToward);
  const ratio = (c + listenerToward) / denominator;
  return Math.min(DOPPLER_LIMITS.max, Math.max(DOPPLER_LIMITS.min, ratio));
}

/**
 * Doppler ratio from world positions and velocities (Web Audio's PannerNode has no Doppler).
 * Returns 1 when source and listener coincide.
 */
export function dopplerFromMotion(
  sx: number,
  sy: number,
  sz: number,
  svx: number,
  svy: number,
  svz: number,
  lx: number,
  ly: number,
  lz: number,
  lvx: number,
  lvy: number,
  lvz: number,
  c = SPEED_OF_SOUND,
): number {
  // Unit vector from the source to the listener.
  const dx = lx - sx;
  const dy = ly - sy;
  const dz = lz - sz;
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (length < 1e-3) return 1;
  const ux = dx / length;
  const uy = dy / length;
  const uz = dz / length;
  const sourceToward = svx * ux + svy * uy + svz * uz;
  const listenerToward = -(lvx * ux + lvy * uy + lvz * uz);
  return dopplerRatio(sourceToward, listenerToward, c);
}

/** Cents for a pitch ratio (what `detune` AudioParams take). */
export function ratioToCents(ratio: number): number {
  return 1200 * Math.log2(ratio);
}
