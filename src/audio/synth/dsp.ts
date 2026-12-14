/**
 * Small, allocation-free DSP building blocks shared by the offline sound renderers (pure
 * functions filling Float32Arrays at load) and the engine AudioWorklet.
 */

const TWO_PI = Math.PI * 2;

/** Fast seeded white noise in [−1, 1) (xorshift32). Seed it from a core/rng stream. */
export class WhiteNoise {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 0x9e3779b9;
  }

  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state / 2147483648 - 1;
  }

  /** Uniform in [0, 1). */
  unit(): number {
    return (this.next() + 1) * 0.5;
  }
}

/** Paul Kellet's economy pink-noise filter over a white source. */
export class PinkNoise {
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;

  constructor(private readonly white: WhiteNoise) {}

  next(): number {
    const w = this.white.next();
    this.b0 = 0.99765 * this.b0 + w * 0.099046;
    this.b1 = 0.963 * this.b1 + w * 0.2965164;
    this.b2 = 0.57 * this.b2 + w * 1.0526913;
    return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.2;
  }
}

/** One-pole low-pass (state + coefficient). */
export class OnePole {
  private y = 0;
  private a = 0;

  constructor(cutoff: number, sampleRate: number) {
    this.setCutoff(cutoff, sampleRate);
  }

  setCutoff(cutoff: number, sampleRate: number): void {
    this.a = Math.exp((-TWO_PI * Math.min(cutoff, sampleRate * 0.49)) / sampleRate);
  }

  process(x: number): number {
    this.y = x + (this.y - x) * this.a;
    return this.y;
  }

  reset(value = 0): void {
    this.y = value;
  }
}

export type BiquadKind = 'lowpass' | 'highpass' | 'bandpass' | 'peak';

/** RBJ biquad (direct form I). */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(kind: BiquadKind, frequency: number, q: number, sampleRate: number, gainDb = 0) {
    this.set(kind, frequency, q, sampleRate, gainDb);
  }

  set(kind: BiquadKind, frequency: number, q: number, sampleRate: number, gainDb = 0): void {
    const f = Math.min(Math.max(frequency, 10), sampleRate * 0.45);
    const w = (TWO_PI * f) / sampleRate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * Math.max(q, 0.05));
    let b0: number;
    let b1: number;
    let b2: number;
    let a0: number;
    let a1: number;
    let a2: number;
    switch (kind) {
      case 'lowpass':
        b0 = (1 - cos) / 2;
        b1 = 1 - cos;
        b2 = (1 - cos) / 2;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'highpass':
        b0 = (1 + cos) / 2;
        b1 = -(1 + cos);
        b2 = (1 + cos) / 2;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'bandpass':
        b0 = alpha;
        b1 = 0;
        b2 = -alpha;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      case 'peak': {
        const amp = Math.pow(10, gainDb / 40);
        b0 = 1 + alpha * amp;
        b1 = -2 * cos;
        b2 = 1 - alpha * amp;
        a0 = 1 + alpha / amp;
        a1 = -2 * cos;
        a2 = 1 - alpha / amp;
        break;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    // Flush denormals: long silent tails would otherwise slow the audio thread.
    this.y1 = Math.abs(y) < 1e-20 ? 0 : y;
    return this.y1;
  }

  reset(): void {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
}

/** Damped sinusoid bank: modal synthesis of struck objects. */
export function addMode(
  out: Float32Array,
  sampleRate: number,
  start: number,
  frequency: number,
  amplitude: number,
  decaySeconds: number,
  phase = 0,
): void {
  const w = (TWO_PI * frequency) / sampleRate;
  const decay = Math.exp(-1 / (decaySeconds * sampleRate));
  let env = amplitude;
  const end = Math.min(out.length, start + Math.ceil(decaySeconds * sampleRate * 7));
  for (let i = Math.max(0, start); i < end; i++) {
    out[i] += env * Math.sin(w * (i - start) + phase);
    env *= decay;
  }
}

/** Scales the buffer so its peak magnitude is `peak` (no-op on silence). */
export function normalize(out: Float32Array, peak = 0.9): Float32Array {
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, Math.abs(out[i]));
  if (max > 1e-9) {
    const k = peak / max;
    for (let i = 0; i < out.length; i++) out[i] *= k;
  }
  return out;
}

/**
 * Scales the buffer so the RMS of its first `seconds` is `target` (equal loudness across
 * variants, whatever their transients), then down again if the peak would pass `maxPeak`.
 */
export function normalizeLoudness(
  out: Float32Array,
  sampleRate: number,
  target: number,
  seconds: number,
  maxPeak = 0.98,
): Float32Array {
  const level = rms(out, 0, Math.ceil(seconds * sampleRate));
  if (level < 1e-9) return out;
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const k = Math.min(target / level, maxPeak / peak);
  for (let i = 0; i < out.length; i++) out[i] *= k;
  return out;
}

/** Short linear fades at both ends (no clicks on one-shots). */
export function fadeEdges(
  out: Float32Array,
  sampleRate: number,
  inSeconds = 0.002,
  outSeconds = 0.01,
): Float32Array {
  const fi = Math.min(out.length, Math.floor(inSeconds * sampleRate));
  const fo = Math.min(out.length, Math.floor(outSeconds * sampleRate));
  for (let i = 0; i < fi; i++) out[i] *= i / fi;
  for (let i = 0; i < fo; i++) out[out.length - 1 - i] *= i / fo;
  return out;
}

/**
 * Makes a buffer loop seamlessly: renders were made `overlap` seconds longer than the loop;
 * the extra tail is crossfaded into the head and the result is the loop length.
 */
export function makeLoop(rendered: Float32Array, sampleRate: number, overlapSeconds: number): Float32Array {
  const overlap = Math.min(Math.floor(overlapSeconds * sampleRate), Math.floor(rendered.length / 3));
  const length = rendered.length - overlap;
  const out = rendered.slice(0, length);
  for (let i = 0; i < overlap; i++) {
    const t = i / overlap;
    out[i] = rendered[i] * Math.sqrt(t) + rendered[length + i] * Math.sqrt(1 - t);
  }
  return out;
}

/** Soft clipper (tanh-like, cheap). */
export function softClip(x: number): number {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/** Root-mean-square of a range. */
export function rms(data: Float32Array, start = 0, end = data.length): number {
  let sum = 0;
  const s = Math.max(0, start);
  const e = Math.min(data.length, end);
  for (let i = s; i < e; i++) sum += data[i] * data[i];
  return e > s ? Math.sqrt(sum / (e - s)) : 0;
}

/** Goertzel magnitude of `frequency` in a block (normalised by length). */
export function toneMagnitude(
  data: Float32Array,
  frequency: number,
  sampleRate: number,
  start = 0,
  end = data.length,
): number {
  const w = (TWO_PI * frequency) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = start; i < end; i++) {
    const s0 = data[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.sqrt(Math.max(0, power)) / Math.max(1, end - start);
}
