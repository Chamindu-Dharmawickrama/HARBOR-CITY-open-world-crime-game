import type { Rng } from '../../core/rng';
import type { Mixer } from '../mix/mixer';
import type { SoundBank } from '../sound-bank';
import { LoopVoice } from '../voices/loop-voice';
import { playRequest, type VoicePool } from '../voices/voice-pool';
import type { AmbienceMix } from './ambience-mix';

const LAYERS = ['traffic', 'water', 'rain', 'drips', 'wind', 'crickets', 'nightlife', 'hum'] as const;
type Layer = (typeof LAYERS)[number];

/** Loudness of each layer at mix level 1. */
const LAYER_GAIN: Readonly<Record<Layer, number>> = {
  traffic: 0.32,
  water: 0.3,
  rain: 0.42,
  drips: 0.22,
  wind: 0.34,
  crickets: 0.13,
  nightlife: 0.16,
  hum: 0.14,
};

interface OneShotKind {
  readonly sound: string;
  readonly rate: keyof AmbienceMix;
  /** Distance range (m) and height above the listener. */
  readonly near: number;
  readonly far: number;
  readonly height: number;
  readonly gain: number;
  readonly maxDistance: number;
}

const ONE_SHOTS: readonly OneShotKind[] = [
  { sound: 'bird', rate: 'birdsPerMinute', near: 8, far: 40, height: 6, gain: 0.35, maxDistance: 70 },
  { sound: 'gull', rate: 'gullsPerMinute', near: 15, far: 70, height: 14, gain: 0.45, maxDistance: 140 },
  {
    sound: 'foghorn',
    rate: 'foghornsPerMinute',
    near: 350,
    far: 900,
    height: 5,
    gain: 1.6,
    maxDistance: 2500,
  },
  { sound: 'horn:car', rate: 'hornsPerMinute', near: 30, far: 120, height: 1, gain: 0.35, maxDistance: 200 },
  { sound: 'dog', rate: 'dogsPerMinute', near: 25, far: 90, height: 1, gain: 0.4, maxDistance: 160 },
];

/**
 * Background sound: stereo loop layers (two decorrelated loops per layer, panned apart) whose
 * levels follow the ambience mix, plus ambient one-shots (birds, gulls, foghorns, distant horns,
 * dogs) placed around the listener as Poisson events through the voice pool at low priority.
 */
export class AmbiencePlayer {
  private readonly layers: Record<Layer, [LoopVoice, LoopVoice]>;
  private readonly levels = {} as Record<Layer, number>;
  /** One-shots played since boot (probe). */
  oneShots = 0;

  constructor(
    mixer: Mixer,
    ctx: BaseAudioContext,
    private readonly bank: SoundBank,
    private readonly pool: VoicePool,
    private readonly rng: Rng,
  ) {
    const layers = {} as Record<Layer, [LoopVoice, LoopVoice]>;
    for (const layer of LAYERS) {
      const left = bank.get(`loop:${layer}`, 0);
      const right = bank.get(`loop:${layer}`, 1);
      layers[layer] = [
        new LoopVoice(ctx, mixer, left, 'ambience', { positional: false, pan: -0.65, offset: 0 }),
        new LoopVoice(ctx, mixer, right, 'ambience', {
          positional: false,
          pan: 0.65,
          offset: right.duration * 0.37,
        }),
      ];
      this.levels[layer] = 0;
    }
    this.layers = layers;
  }

  start(): void {
    for (const layer of LAYERS) for (const loop of this.layers[layer]) loop.start();
  }

  /** Layer levels as played (probe). */
  get layerLevels(): Readonly<Record<Layer, number>> {
    return this.levels;
  }

  /**
   * Follows `mix` (layers glide over ~1 s), adds the rush of air at speed (`speedWind` 0..1) and
   * rolls the dice for one-shots around (x, y, z).
   */
  update(mix: AmbienceMix, speedWind: number, dt: number, x: number, y: number, z: number): void {
    for (const layer of LAYERS) {
      let level = mix[layer];
      if (layer === 'wind') level = Math.max(level, speedWind);
      level = Math.min(1, Math.max(0, level));
      this.levels[layer] = level;
      const [a, b] = this.layers[layer];
      const gain = level * LAYER_GAIN[layer];
      a.setLevel(gain, 0.8);
      b.setLevel(gain, 0.8);
      if (layer === 'wind') {
        const tone = Math.max(mix.windTone, speedWind);
        const cutoff = 500 + 3500 * tone;
        a.setFilter(cutoff, 0.3);
        b.setFilter(cutoff * 1.1, 0.3);
        a.setRate(0.85 + 0.35 * tone, 0.4);
        b.setRate(0.9 + 0.3 * tone, 0.4);
      }
    }
    for (const kind of ONE_SHOTS) {
      const perMinute = mix[kind.rate];
      if (perMinute <= 0 || this.rng.next() >= (perMinute / 60) * dt) continue;
      const angle = this.rng.range(0, Math.PI * 2);
      const distance = this.rng.range(kind.near, kind.far);
      const req = playRequest(this.bank.get(kind.sound, this.rng.int(0, 8)), 'ambience');
      req.x = x + Math.cos(angle) * distance;
      req.y = y + kind.height * this.rng.range(0.5, 1.2);
      req.z = z + Math.sin(angle) * distance;
      req.gain = kind.gain;
      req.rate = this.rng.range(0.92, 1.08);
      req.priority = 12;
      req.maxDistance = kind.maxDistance;
      req.propagate = true;
      req.wet = 0.35;
      if (this.pool.play(req) >= 0) this.oneShots++;
    }
  }
}
