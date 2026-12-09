/**
 * Sun and moon positions over the 24 h clock (pure). Harbor City sits at 40° N in early
 * summer: the sun rises in the east-north-east a little before 06:00, stands in the south at
 * 12:45 and sets around 19:35. The moon follows the sun by its phase (full moon rises at sunset)
 * over a 29.5-day month that starts a few nights before full.
 *
 * Directions are unit vectors pointing toward the body in world space: +X east, −Z north, +Y up.
 */

const DEG = Math.PI / 180;

export const CELESTIAL = {
  latitude: 40 * DEG,
  sunDeclination: 15 * DEG,
  /** Local solar noon (h). */
  noon: 12.75,
  /** Synodic month in game days. */
  lunarDays: 29.53,
  /** Phase at day 0, 00:00 (0 = new, 0.5 = full). */
  startPhase: 0.4,
} as const;

export interface SkyBody {
  x: number;
  y: number;
  z: number;
  /** Angle above the horizon (rad, negative below). */
  elevation: number;
}

export function createSkyBody(): SkyBody {
  return { x: 0, y: 1, z: 0, elevation: Math.PI / 2 };
}

/** Position of a body with hour angle `h` and declination `dec` (rad) for the city's latitude. */
function place(h: number, dec: number, out: SkyBody): SkyBody {
  const lat = CELESTIAL.latitude;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  // Azimuth from north, clockwise (east = +90°).
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) + Math.PI;
  const c = Math.cos(el);
  out.x = c * Math.sin(az);
  out.y = Math.sin(el);
  out.z = -c * Math.cos(az);
  out.elevation = el;
  return out;
}

/** The sun at a time of day. */
export function sunPosition(hours: number, out: SkyBody): SkyBody {
  return place((hours - CELESTIAL.noon) * 15 * DEG, CELESTIAL.sunDeclination, out);
}

/** Moon phase (0 = new, 0.5 = full, wrapping at 1) on a game day and hour. */
export function moonPhase(day: number, hours: number): number {
  const p = CELESTIAL.startPhase + (day + hours / 24) / CELESTIAL.lunarDays;
  return p - Math.floor(p);
}

/** Fraction of the moon's disc that is lit (0 new … 1 full). */
export function moonIllumination(phase: number): number {
  return 0.5 - 0.5 * Math.cos(phase * 2 * Math.PI);
}

/** The moon: it trails the sun by `phase` of a day, and its declination swings opposite the sun's. */
export function moonPosition(day: number, hours: number, out: SkyBody): SkyBody {
  const phase = moonPhase(day, hours);
  const h = (hours - CELESTIAL.noon - phase * 24) * 15 * DEG;
  return place(h, CELESTIAL.sunDeclination * Math.cos(phase * 2 * Math.PI), out);
}

/** 0 by night, 1 by day: the sun's light ramps in from −6° (civil twilight) to +8°. */
export function daylight(sunElevation: number): number {
  const t = (sunElevation / DEG + 6) / 14;
  const s = Math.max(0, Math.min(1, t));
  return s * s * (3 - 2 * s);
}
