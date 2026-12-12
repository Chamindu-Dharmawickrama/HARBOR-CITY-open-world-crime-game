/**
 * Ambience mix: which background layers play how loud, and how often ambient one-shots happen,
 * from where the listener is (soundscape weights, water nearby, enclosure, height), the hour and
 * the weather. Pure; the ambience player follows these targets smoothly.
 */

/** The kinds of place a soundscape is made of (the game maps its districts onto these). */
export interface SoundscapeWeights {
  /** Dense city: traffic, horns, nightlife. */
  urban: number;
  /** Docks and industry: machinery hum, foghorns, gulls. */
  industrial: number;
  /** Houses and parks: birds by day, crickets by night. */
  residential: number;
}

export interface AmbienceInput {
  readonly places: SoundscapeWeights;
  /** Share of open water around the listener 0..1. */
  readonly water: number;
  /** Hours 0..24. */
  readonly hour: number;
  /** Rain intensity 0..1 and wetness 0..1. */
  readonly rain: number;
  readonly wetness: number;
  /** Wind speed (m/s). */
  readonly wind: number;
  /** Fog amount 0..1. */
  readonly fog: number;
  /** Under a roof (tunnel, bridge deck) 0..1. */
  readonly enclosed: number;
  /** Listener height above the ground (m): street sounds fade with altitude. */
  readonly height: number;
  /** City traffic density 0..1 (from the density curves). */
  readonly traffic: number;
}

/** Loop levels 0..1 and one-shot rates (events per minute). */
export interface AmbienceMix {
  traffic: number;
  water: number;
  rain: number;
  /** Rain hitting hard, wet surfaces (drips, splashes). */
  drips: number;
  wind: number;
  /** Wind loop brightness 0..1. */
  windTone: number;
  crickets: number;
  nightlife: number;
  hum: number;
  birdsPerMinute: number;
  gullsPerMinute: number;
  foghornsPerMinute: number;
  hornsPerMinute: number;
  dogsPerMinute: number;
}

export function createAmbienceMix(): AmbienceMix {
  return {
    traffic: 0,
    water: 0,
    rain: 0,
    drips: 0,
    wind: 0,
    windTone: 0,
    crickets: 0,
    nightlife: 0,
    hum: 0,
    birdsPerMinute: 0,
    gullsPerMinute: 0,
    foghornsPerMinute: 0,
    hornsPerMinute: 0,
    dogsPerMinute: 0,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Daylight 0 (night) … 1 (day), with dawn 5–7 and dusk 19–21. */
export function daylightFactor(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smoothstep(5, 7, h) * (1 - smoothstep(19, 21, h));
}

/** Night-life curve: evenings and late nights (peaks around midnight). */
export function nightlifeFactor(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 19) return smoothstep(19, 23, h);
  if (h < 4) return 1 - smoothstep(2, 4, h);
  return 0;
}

/** Dawn chorus boost (birds sing most in the early morning). */
function dawnFactor(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smoothstep(5, 6.5, h) * (1 - smoothstep(8, 10, h));
}

export function ambienceMix(input: AmbienceInput, out: AmbienceMix): AmbienceMix {
  const { urban, industrial, residential } = input.places;
  const day = daylightFactor(input.hour);
  const night = 1 - day;
  const open = 1 - Math.min(1, Math.max(0, input.enclosed));
  // Street-level sounds thin out with altitude (from 15 m up to ~120 m).
  const street = 1 - 0.85 * smoothstep(15, 120, input.height);
  const dry = 1 - Math.min(1, input.rain * 1.5);
  const traffic = Math.min(1, Math.max(0, input.traffic));

  out.traffic =
    (0.25 + 0.75 * traffic) * (urban * 0.9 + industrial * 0.55 + residential * 0.3) * (0.55 + 0.45 * street);
  out.water = Math.min(1, input.water) * (0.6 + 0.4 * open) * (0.7 + 0.3 * Math.min(1, input.wind / 8));
  out.rain = input.rain * (0.35 + 0.65 * open);
  out.drips = Math.min(1, input.wetness) * (0.3 + 0.7 * input.rain) * street;
  out.wind =
    Math.min(1, input.wind / 13) * (0.25 + 0.75 * open) * (0.6 + 0.4 * smoothstep(5, 80, input.height));
  out.windTone = Math.min(1, input.wind / 15);
  out.crickets = night * (residential + 0.35 * industrial) * dry * open * street;
  out.nightlife = nightlifeFactor(input.hour) * urban * (0.4 + 0.6 * dry) * street;
  out.hum = industrial * (0.35 + 0.25 * night) * street;
  out.birdsPerMinute = day * (residential * 7 + urban * 1.5) * (1 + 2 * dawnFactor(input.hour)) * dry * open;
  out.gullsPerMinute = Math.min(1, input.water + industrial * 0.4) * (0.4 + 0.6 * day) * 5 * dry * open;
  out.foghornsPerMinute =
    Math.min(1, input.water) * (0.25 + 2.2 * input.fog) * (0.3 + 0.7 * industrial + 0.3 * urban);
  out.hornsPerMinute = traffic * (urban * 6 + industrial * 1.5 + residential * 0.6) * street;
  out.dogsPerMinute = residential * (0.4 + 0.8 * night) * dry * street;
  return out;
}
