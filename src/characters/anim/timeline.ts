/** A key: its time comes first. */
type Timed = readonly [number, ...number[]];

/**
 * The key times that some tracks of a clip share. `seek` finds the place once, `read` interpolates the values of each
 * track there (Catmull-Rom; loops wrap, one-shots hold their first and last key).
 */
export class Timeline {
  private readonly times: Float64Array;
  /** Where in the values the four keys around the place start, and what each of them counts. */
  private o0 = 0;
  private o1 = 0;
  private o2 = 0;
  private o3 = 0;
  private w0 = 0;
  private w1 = 1;
  private w2 = 0;
  private w3 = 0;

  constructor(
    keys: readonly Timed[],
    private readonly loop: boolean,
  ) {
    this.times = Float64Array.from(keys, (k) => k[0]);
  }

  /** Are these keys at the same times? */
  has(keys: readonly Timed[]): boolean {
    return keys.length === this.times.length && keys.every((k, i) => k[0] === this.times[i]);
  }

  /** Goes to normalised time t (0..1). */
  seek(t: number): void {
    const { times, loop } = this;
    const n = times.length;
    if (n === 1) return;
    // The last key at or before t (−1: t is before the first one).
    let lo = -1;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid;
    }
    if (!loop && (lo < 0 || hi === n)) {
      this.hold(lo < 0 ? 0 : n - 1);
      return;
    }
    const from = lo < 0 ? n - 1 : lo;
    const to = hi === n ? 0 : hi;
    const t0 = lo < 0 ? times[from] - 1 : times[from];
    const t1 = hi === n ? times[to] + 1 : times[to];
    const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    this.o0 = 3 * (loop ? (from + n - 1) % n : Math.max(0, from - 1));
    this.o1 = 3 * from;
    this.o2 = 3 * to;
    this.o3 = 3 * (loop ? (to + 1) % n : Math.min(n - 1, to + 1));
    const u2 = u * u;
    const u3 = u2 * u;
    this.w0 = 0.5 * (2 * u2 - u - u3);
    this.w1 = 0.5 * (2 - 5 * u2 + 3 * u3);
    this.w2 = 0.5 * (u + 4 * u2 - 3 * u3);
    this.w3 = 0.5 * (u3 - u2);
  }

  /** The three values of a track at the place of the last `seek`. */
  read(values: Float64Array, out: Float64Array): void {
    const { o0, o1, o2, o3, w0, w1, w2, w3 } = this;
    out[0] = values[o0] * w0 + values[o1] * w1 + values[o2] * w2 + values[o3] * w3;
    out[1] = values[o0 + 1] * w0 + values[o1 + 1] * w1 + values[o2 + 1] * w2 + values[o3 + 1] * w3;
    out[2] = values[o0 + 2] * w0 + values[o1 + 2] * w1 + values[o2 + 2] * w2 + values[o3 + 2] * w3;
  }

  private hold(key: number): void {
    this.o0 = this.o1 = this.o2 = this.o3 = 3 * key;
    this.w0 = this.w2 = this.w3 = 0;
    this.w1 = 1;
  }
}
