import * as THREE from 'three';
import type { SkyBody } from '../../core/celestial';
import type { WeatherParams } from '../../core/weather';

/**
 * The look of the sky and its light for one moment (pure, allocation-free): sky dome colours, the
 * key light (the sun by day, the moon by night, faded through zero between them so shadows never
 * jump), ambient light, fog, exposure, stars, clouds and how strongly artificial lights glow.
 * Colours are linear RGB.
 */
export interface SkyState {
  readonly zenith: THREE.Color;
  readonly horizon: THREE.Color;
  readonly ground: THREE.Color;
  /** Colour of the sun disc and glow (zero below the horizon). */
  readonly sunDisc: THREE.Color;
  /** Direction toward the key light (unit, never below 8° elevation). */
  readonly keyDir: THREE.Vector3;
  readonly keyColor: THREE.Color;
  keyIntensity: number;
  /** True while the moon is the key light. */
  moonKey: boolean;
  readonly hemiSky: THREE.Color;
  readonly hemiGround: THREE.Color;
  hemiIntensity: number;
  envIntensity: number;
  readonly fogColor: THREE.Color;
  /** Fog extinction at sea level (1/m). */
  fogDensity: number;
  exposure: number;
  /** 0 by day … 1 at night: windows, lamps, signs and headlights. */
  night: number;
  stars: number;
  /** Brightness of the moon disc. */
  moon: number;
  clouds: number;
  readonly cloudLit: THREE.Color;
  readonly cloudShade: THREE.Color;
  /** Lightning flash 0..1 (already applied to the sky and ambient). */
  flash: number;
}

export function createSkyState(): SkyState {
  const c = (): THREE.Color => new THREE.Color(0, 0, 0);
  return {
    zenith: c(),
    horizon: c(),
    ground: c(),
    sunDisc: c(),
    keyDir: new THREE.Vector3(0, 1, 0),
    keyColor: c(),
    keyIntensity: 0,
    moonKey: false,
    hemiSky: c(),
    hemiGround: c(),
    hemiIntensity: 0,
    envIntensity: 0,
    fogColor: c(),
    fogDensity: 0,
    exposure: 1,
    night: 0,
    stars: 0,
    moon: 0,
    clouds: 0,
    cloudLit: c(),
    cloudShade: c(),
    flash: 0,
  };
}

export interface SkyInput {
  readonly sun: SkyBody;
  readonly moon: SkyBody;
  /** Lit fraction of the moon (0 new … 1 full). */
  readonly moonLight: number;
  readonly weather: WeatherParams;
  readonly flash: number;
}

export const SKY = {
  /** Direct sunlight at full day (directional intensity). */
  sun: 3.1,
  /** Moonlight under a full moon. */
  moon: 0.22,
  /** Exposure by day and by night (the eye adapts). */
  exposureDay: 0.9,
  exposureNight: 1.9,
  /** Fog: clear air, plus ground fog and rain (1/m at sea level). */
  fogClear: 0.00045,
  fogThick: 0.0105,
  fogRain: 0.0022,
  /** Minimum key-light elevation (rad): grazing light makes endless shadows. */
  minKeyElevation: (8 * Math.PI) / 180,
} as const;

const DEG = Math.PI / 180;

interface Key {
  e: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  sun: THREE.Color;
}

const key = (e: number, zenith: number, horizon: number, sun: number): Key => ({
  e: e * DEG,
  zenith: new THREE.Color(zenith),
  horizon: new THREE.Color(horizon),
  sun: new THREE.Color(sun),
});

/** Sky colours by sun elevation (sRGB hex, converted to linear by THREE.Color). */
const KEYS: readonly Key[] = [
  key(-90, 0x020409, 0x050912, 0x000000),
  key(-18, 0x03060e, 0x0a1020, 0x000000),
  key(-10, 0x0a1430, 0x1c2440, 0x000000),
  key(-4, 0x1a2c58, 0x5a4a5e, 0x501808),
  key(0, 0x2d4f86, 0xe88a50, 0xff7a30),
  key(5, 0x3866a6, 0xf0b27a, 0xffa858),
  key(12, 0x3d74bc, 0xd6d6d0, 0xffdcaa),
  key(25, 0x3d78c2, 0xc6dbea, 0xfff2d8),
  key(90, 0x2b67b3, 0xb8d4ea, 0xfff8ee),
];

const MOONLIGHT = new THREE.Color(0x9fb4ff);
/** Daylight bounced around the streets (linear, luminance ≈ 1). */
const BOUNCE = new THREE.Color(1.04, 0.99, 0.93);
const GROUND_DAY = new THREE.Color(0x6b6255);
const GROUND_NIGHT = new THREE.Color(0x0c0d10);
const FLASH = new THREE.Color(0.55, 0.6, 0.8);
/** Light pollution: the city's lights on the night horizon and the cloud base. */
const CITY_GLOW = new THREE.Color(0x2c2117);
const glow = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);
const grey = new THREE.Color();
const tmp = new THREE.Color();

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function luminance(c: THREE.Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/** Mixes `c` toward a grey of the same brightness times `dark` by `amount`. */
function overcast(c: THREE.Color, amount: number, dark: number): void {
  const l = luminance(c) * dark;
  grey.setRGB(l * 0.96, l * 0.99, l * 1.03);
  c.lerp(grey, amount);
}

export function evaluateSky(input: SkyInput, out: SkyState): SkyState {
  const { sun, moon, weather } = input;
  const e = sun.elevation;

  // Sky gradient keyframes.
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].e <= e) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = smooth(0, 1, (e - a.e) / (b.e - a.e));
  out.zenith.copy(a.zenith).lerp(b.zenith, t);
  out.horizon.copy(a.horizon).lerp(b.horizon, t);
  out.sunDisc.copy(a.sun).lerp(b.sun, t);
  const keySun = tmp.copy(out.sunDisc);

  const clouds = weather.clouds;
  const dim = weather.dim;
  const day = smooth(-6 * DEG, 8 * DEG, e);
  // Clouds grey the sky (darker the heavier they are).
  const cover = smooth(0.2, 1, clouds) * 0.9;
  overcast(out.zenith, cover, 1.25 - 0.75 * dim);
  overcast(out.horizon, cover, 1.05 - 0.6 * dim);
  out.ground
    .copy(GROUND_NIGHT)
    .lerp(GROUND_DAY, day)
    .multiplyScalar(0.55 + 0.45 * (1 - dim));
  out.sunDisc.multiplyScalar((1 - smooth(0.5, 1, clouds)) * smooth(-2 * DEG, 1 * DEG, e));
  const dark = 1 - day;
  out.horizon.add(glow.copy(CITY_GLOW).multiplyScalar(dark * (0.45 + 0.8 * clouds)));
  out.zenith.add(glow.copy(CITY_GLOW).multiplyScalar(dark * 0.3 * clouds));

  // Key light: the sun down to −3°, then the moon (both near zero at the switch).
  const sunI = SKY.sun * smooth(-3 * DEG, 10 * DEG, e) * (1 - 0.88 * dim);
  const moonUp = smooth(-2 * DEG, 10 * DEG, moon.elevation);
  const moonI = SKY.moon * input.moonLight * moonUp * (1 - 0.8 * clouds) * smooth(-3 * DEG, -9 * DEG, e);
  out.moonKey = e < -3 * DEG;
  const body = out.moonKey ? moon : sun;
  const el = Math.max(body.elevation, SKY.minKeyElevation);
  const horiz = Math.hypot(body.x, body.z) || 1;
  out.keyDir.set((body.x / horiz) * Math.cos(el), Math.sin(el), (body.z / horiz) * Math.cos(el));
  if (out.moonKey) {
    out.keyColor.copy(MOONLIGHT);
    out.keyIntensity = moonI;
  } else {
    out.keyColor.copy(keySun).lerp(WHITE, 0.15);
    overcast(out.keyColor, cover * 0.7, 1);
    out.keyIntensity = sunI;
  }

  // Ambient: sky and ground bounce; overcast light is mostly diffuse.
  out.hemiSky.copy(out.zenith).lerp(out.horizon, 0.45);
  const skyL = Math.max(1e-4, luminance(out.hemiSky));
  out.hemiSky.multiplyScalar(1 / skyL);
  // By day most of a street's ambient light is bounced off sunlit facades and paving, not the
  // deep blue of the open sky: keep only a cool tint.
  out.hemiSky.lerp(BOUNCE, 0.55 * day);
  out.hemiGround.copy(out.ground).multiplyScalar(1 / Math.max(1e-4, luminance(out.ground)));
  out.hemiGround.lerp(WHITE, 0.2);
  out.hemiIntensity =
    (0.58 * day + 0.05) * (1 + 0.55 * clouds * day) * (1 - 0.45 * dim) + 0.35 * moonI + 0.04;
  out.envIntensity = 0.3 + 0.18 * day;

  // Fog follows the horizon, thicker in rain and ground fog.
  out.fogColor.copy(out.horizon).lerp(out.zenith, 0.15);
  out.fogDensity = SKY.fogClear + SKY.fogThick * weather.fog * weather.fog + SKY.fogRain * weather.rain;

  out.exposure = SKY.exposureNight + (SKY.exposureDay - SKY.exposureNight) * day + 0.25 * dim * day;
  out.night = Math.max(1 - smooth(-2 * DEG, 6 * DEG, e), 0.65 * smooth(0.7, 0.95, dim) * day);
  out.stars = (1 - smooth(-14 * DEG, -6 * DEG, e)) * (1 - clouds) * (1 - clouds);
  out.moon = moonUp * (0.35 + 0.65 * input.moonLight) * (1 - smooth(0.6, 1, clouds)) * (1 - 0.8 * day);
  out.clouds = clouds;
  out.cloudLit
    .copy(out.horizon)
    .multiplyScalar(1.25)
    .lerp(keySun, 0.25 * day * (1 - dim));
  out.cloudShade.copy(out.cloudLit).multiplyScalar(0.62 - 0.32 * dim);

  // Lightning lights up the sky and everything under it for a moment.
  out.flash = input.flash;
  if (input.flash > 0) {
    out.zenith.add(tmp.copy(FLASH).multiplyScalar(input.flash * 0.6));
    out.horizon.add(tmp.copy(FLASH).multiplyScalar(input.flash));
    out.cloudLit.add(tmp.copy(FLASH).multiplyScalar(input.flash * 1.5));
    out.cloudShade.add(tmp.copy(FLASH).multiplyScalar(input.flash));
    out.hemiIntensity += input.flash * 2.2;
  }
  return out;
}
