import type { MarkKind } from '../../rendering/effects/ground-marks';
import type { WheelState } from '../sim/raycast-vehicle';

/**
 * What a wheel leaves behind. Slip is counted as in the tyre model: 1 is where a tyre grips best. Ordinary driving
 * stays below 0.5, full braking lies between 0.7 and 1.5, a locked wheel far above.
 */
export const WHEEL_TRACES = {
  /** Slip at which rubber begins to stay on the road, and from which the mark is as dark as it gets. */
  markFrom: 0.55,
  markFull: 1.5,
  /** Below this speed of sliding nothing rubs off (m/s). */
  markSlide: 0.4,
  /** A soaked road takes this share of it away. */
  washed: 0.8,
  /** How dark the track of a rolling wheel is on loose ground. */
  rolling: 0.35,
  /** A tyre smokes from this speed of sliding on, and most from this one (m/s). Puffs per second. */
  smokeFrom: 5,
  smokeFull: 14,
  smoke: 42,
  /** Dust on loose ground: puffs per second at `dustFull` (m/s), for a surface with `dust` 1. */
  dust: 16,
  dustFull: 14,
  /** Bits per second when a wheel slides on loose ground. */
  soil: 22,
  /** Spray on a soaked road begins at the first speed and is thickest from the second one on (m/s). Puffs per second. */
  sprayFrom: 6,
  sprayFull: 28,
  spray: 50,
  /** The front wheels throw up this share of it: the wheel arches and the car itself catch the rest. */
  sprayFront: 0.25,
  /** Bare metal on a hard road: sparks per second for each m/s, at most `sparksMost`, from this speed on (m/s). */
  sparks: 9,
  sparksMost: 140,
  sparksFrom: 4,
  /** Width of the scratch of a wheel without its tyre (m). */
  scratch: 0.06,
} as const;

/** What one wheel does in this step. */
export interface WheelTrace {
  /** How dark its mark is, 0 (none) … 1, what kind and how wide (m). */
  mark: number;
  kind: MarkKind;
  width: number;
  /** Puffs, bits and sparks per second. */
  smoke: number;
  dust: number;
  soil: number;
  spray: number;
  sparks: number;
}

export function createWheelTrace(): WheelTrace {
  return { mark: 0, kind: 'rubber', width: 0, smoke: 0, dust: 0, soil: 0, spray: 0, sparks: 0 };
}

/** How far `value` is on the way from `from` to `to`, 0 … 1. */
const share = (value: number, from: number, to: number): number =>
  Math.min(1, Math.max(0, (value - from) / (to - from)));

type Rolling = Pick<WheelState, 'front' | 'grounded' | 'slip' | 'slide' | 'surface' | 'flat' | 'detached'>;

/** What a wheel of `width` m leaves behind at `speed` (m/s) on ground that is `wetness` (0 … 1) wet. */
export function traceOf(w: Rolling, speed: number, wetness: number, width: number, out: WheelTrace): void {
  const T = WHEEL_TRACES;
  out.mark = out.smoke = out.dust = out.soil = out.spray = out.sparks = 0;
  out.width = width;
  if (!w.grounded) return;
  const { surface } = w;
  const bare = w.detached || w.flat;
  const hard = surface.sound === 'hard' || surface.sound === 'metal';
  if (bare && hard && speed > T.sparksFrom) out.sparks = Math.min(T.sparksMost, T.sparks * speed);
  const slides = w.slide > T.markSlide ? share(w.slip, T.markFrom, T.markFull) : 0;
  const dry = 1 - wetness;
  out.kind = surface.mark === 'furrow' ? 'furrow' : 'rubber';
  if (surface.mark === 'rubber') {
    if (w.detached) {
      out.mark = speed > 1 ? 0.7 : 0;
      out.width = T.scratch;
    } else {
      out.mark = slides * (1 - T.washed * wetness);
      out.smoke = T.smoke * share(w.slide, T.smokeFrom, T.smokeFull) * dry;
    }
  } else if (surface.mark === 'furrow' && speed > 0.5) {
    out.mark = Math.max(T.rolling, w.detached ? 1 : slides);
    out.soil = T.soil * slides;
  }
  out.dust = T.dust * surface.dust * share(Math.max(speed, w.slide), 1, T.dustFull) * dry * dry;
  if (hard) {
    out.spray = T.spray * wetness * wetness * share(speed, T.sprayFrom, T.sprayFull);
    if (w.front) out.spray *= T.sprayFront;
  }
}
