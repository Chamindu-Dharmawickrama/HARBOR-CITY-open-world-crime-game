import type { Rng } from './rng';

/**
 * Weather (pure, sim clock): five kinds with their own look parameters, blended transitions,
 * wetness that builds in the rain and dries afterwards, puddles that lag behind it, lightning
 * in storms with a thunder clap after the sound has travelled, and an automatic cycle that holds
 * each kind for a few game hours. The renderer reads `current`, `wetness`, `puddles` and `flash`;
 * the game turns `strikes` and `thunder` into bus events.
 */

export const WEATHER_KINDS = ['clear', 'overcast', 'rain', 'storm', 'fog'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

export function isWeatherKind(value: string): value is WeatherKind {
  return (WEATHER_KINDS as readonly string[]).includes(value);
}

export interface WeatherParams {
  /** Cloud cover 0..1. */
  clouds: number;
  /** Rain intensity 0..1. */
  rain: number;
  /** Extra ground fog 0..1. */
  fog: number;
  /** Wind speed (m/s). */
  wind: number;
  /** Lightning strikes per minute. */
  lightning: number;
  /** How much the clouds dim the sun 0..1. */
  dim: number;
}

export const WEATHER: Readonly<Record<WeatherKind, Readonly<WeatherParams>>> = {
  clear: { clouds: 0.15, rain: 0, fog: 0, wind: 2, lightning: 0, dim: 0 },
  overcast: { clouds: 0.85, rain: 0, fog: 0.1, wind: 5, lightning: 0, dim: 0.65 },
  rain: { clouds: 0.95, rain: 0.65, fog: 0.25, wind: 6, lightning: 0, dim: 0.8 },
  storm: { clouds: 1, rain: 1, fog: 0.3, wind: 13, lightning: 5, dim: 0.9 },
  fog: { clouds: 0.6, rain: 0, fog: 1, wind: 1, lightning: 0, dim: 0.55 },
};

export const WEATHER_TIMING = {
  /** Default transition between kinds (sim s). */
  transition: 45,
  /** Seconds of full rain to soak the city. */
  soak: 50,
  /** Seconds to dry from soaked in clear weather (cloud cover slows it). */
  dry: 240,
  /** Puddles follow the square of wetness with this time constant (s). */
  puddleTime: 40,
  /** Automatic cycle: each kind holds this many game hours. */
  holdMin: 3,
  holdMax: 9,
  /** Lightning: the flash decays at this rate (1/s); strikes land this far away (m). */
  flashDecay: 5,
  strikeMin: 250,
  strikeMax: 2500,
  /** Speed of sound (m/s). */
  sound: 343,
} as const;

/** Which kind may follow which in the automatic cycle (weights). */
export const WEATHER_NEXT: Readonly<Record<WeatherKind, Readonly<Partial<Record<WeatherKind, number>>>>> = {
  clear: { clear: 2, overcast: 3, fog: 1 },
  overcast: { clear: 3, rain: 3, storm: 1, fog: 1 },
  rain: { overcast: 3, storm: 1, clear: 1 },
  storm: { rain: 3, overcast: 1 },
  fog: { clear: 2, overcast: 2 },
};

export interface Strike {
  x: number;
  z: number;
  distance: number;
}

export interface Thunder {
  /** Sim seconds until it is heard. */
  in: number;
  distance: number;
}

const MAX_THUNDER = 6;

export class WeatherState {
  /** Where the transition is heading. */
  kind: WeatherKind;
  /** The kind before the transition. */
  from: WeatherKind;
  /** Transition progress 0..1 (1 = settled). */
  blend = 1;
  /** Blended look parameters. */
  readonly current: WeatherParams;
  wetness = 0;
  puddles = 0;
  /** Lightning flash brightness 0..1 (decays). */
  flash = 0;
  /** False while a command holds the weather. */
  auto = true;
  /** Game hours until the automatic cycle picks the next kind. */
  holdHours: number;
  /** Strikes this step (cleared at the start of each step). */
  readonly strikes: Strike[] = [];
  /** Thunder claps on their way (heard when `in` reaches 0). */
  readonly thunder: Thunder[] = [];
  /** Thunder heard this step. */
  readonly heard: Thunder[] = [];
  private transitionSeconds: number = WEATHER_TIMING.transition;

  constructor(
    private readonly rng: Rng,
    kind: WeatherKind = 'clear',
  ) {
    this.kind = kind;
    this.from = kind;
    this.current = { ...WEATHER[kind] };
    this.holdHours = this.pickHold();
    if (WEATHER[kind].rain > 0) {
      this.wetness = 1;
      this.puddles = 1;
    }
  }

  /** Starts a transition to `kind` over `seconds` (0: at once, wetness included). */
  set(kind: WeatherKind, seconds: number = WEATHER_TIMING.transition): void {
    this.from = this.settled() ? this.kind : this.nearest();
    this.kind = kind;
    this.transitionSeconds = Math.max(0, seconds);
    this.blend = seconds <= 0 ? 1 : 0;
    if (seconds <= 0) {
      Object.assign(this.current, WEATHER[kind]);
      const wet = WEATHER[kind].rain > 0 ? 1 : 0;
      this.wetness = wet;
      this.puddles = wet;
    }
    this.holdHours = this.pickHold();
  }

  settled(): boolean {
    return this.blend >= 1;
  }

  /**
   * Advances by `dt` sim seconds and `gameHours` of the clock. `x`, `z` is where the listener
   * is (strikes land around it).
   */
  step(dt: number, gameHours: number, x = 0, z = 0): void {
    this.strikes.length = 0;
    this.heard.length = 0;
    if (this.auto) {
      this.holdHours -= gameHours;
      if (this.holdHours <= 0) this.set(this.pickNext());
    }
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / Math.max(1e-6, this.transitionSeconds));
      const t = this.blend * this.blend * (3 - 2 * this.blend);
      const a = WEATHER[this.from];
      const b = WEATHER[this.kind];
      const c = this.current;
      c.clouds = a.clouds + (b.clouds - a.clouds) * t;
      c.rain = a.rain + (b.rain - a.rain) * t;
      c.fog = a.fog + (b.fog - a.fog) * t;
      c.wind = a.wind + (b.wind - a.wind) * t;
      c.lightning = a.lightning + (b.lightning - a.lightning) * t;
      c.dim = a.dim + (b.dim - a.dim) * t;
    }
    const rain = this.current.rain;
    if (rain > 0.02) this.wetness = Math.min(1, this.wetness + (rain * dt) / WEATHER_TIMING.soak);
    else
      this.wetness = Math.max(0, this.wetness - (dt * (1 - 0.6 * this.current.clouds)) / WEATHER_TIMING.dry);
    const target = this.wetness * this.wetness;
    this.puddles += (target - this.puddles) * Math.min(1, dt / WEATHER_TIMING.puddleTime);
    this.flash = Math.max(0, this.flash - dt * WEATHER_TIMING.flashDecay);

    if (this.current.lightning > 0 && this.rng.chance((this.current.lightning / 60) * dt)) this.strike(x, z);
    for (let i = this.thunder.length - 1; i >= 0; i--) {
      const t = this.thunder[i];
      t.in -= dt;
      if (t.in <= 0) {
        this.heard.push(t);
        this.thunder.splice(i, 1);
      }
    }
  }

  /** A lightning strike somewhere around (x, z). */
  strike(x: number, z: number): Strike {
    const a = this.rng.range(0, Math.PI * 2);
    const d = this.rng.range(WEATHER_TIMING.strikeMin, WEATHER_TIMING.strikeMax);
    const s: Strike = { x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, distance: d };
    this.strikes.push(s);
    this.flash = Math.min(1, this.flash + 1.4 - d / WEATHER_TIMING.strikeMax);
    if (this.thunder.length < MAX_THUNDER) this.thunder.push({ in: d / WEATHER_TIMING.sound, distance: d });
    return s;
  }

  /** The kind whose parameters are closest to the blended look (mid-transition retargets). */
  private nearest(): WeatherKind {
    return this.blend < 0.5 ? this.from : this.kind;
  }

  private pickHold(): number {
    return this.rng.range(WEATHER_TIMING.holdMin, WEATHER_TIMING.holdMax);
  }

  private pickNext(): WeatherKind {
    const options = WEATHER_NEXT[this.kind];
    let total = 0;
    for (const k of WEATHER_KINDS) total += options[k] ?? 0;
    let r = this.rng.range(0, total);
    for (const k of WEATHER_KINDS) {
      r -= options[k] ?? 0;
      if (r < 0) return k;
    }
    return this.kind;
  }
}
