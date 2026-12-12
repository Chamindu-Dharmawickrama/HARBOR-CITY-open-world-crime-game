import { Biquad, OnePole, softClip, WhiteNoise } from './dsp';

/** Per-block (k-rate) parameters of the engine synth. */
export interface EngineDspParams {
  rpm: number;
  cylinders: number;
  strokes: number;
  uneven: number;
  exhaustHz: number;
  intake: number;
  rough: number;
  diesel: number;
  crackle: number;
  throttle: number;
  load: number;
}

export function createEngineDspParams(): EngineDspParams {
  return {
    rpm: 800,
    cylinders: 4,
    strokes: 4,
    uneven: 0,
    exhaustHz: 120,
    intake: 0.3,
    rough: 0.1,
    diesel: 0,
    crackle: 0,
    throttle: 0,
    load: 0,
  };
}

/** Fixed firing-interval offsets (fractions of one interval) that `uneven` scales. */
const UNEVEN_PATTERN = [0, 0.42, -0.18, 0.3, -0.36, 0.22, -0.08, 0.12, -0.26, 0.34, -0.14, 0.05];
/** Fixed per-cylinder strength differences (a real engine is never perfectly balanced). */
const CYLINDER_GAIN = [1, 0.9, 1.07, 0.95, 1.03, 0.88, 1.1, 0.97, 1.02, 0.92, 1.05, 0.94];

/**
 * Engine synth: a firing-pulse train from crank position (cylinder count, stroke, uneven firing
 * order), excited exhaust resonances, rpm-tracking body low-pass, throttle-gated intake noise,
 * diesel clatter, overrun crackle and load-dependent saturation. Pure and allocation-free; the
 * AudioWorklet calls `render` once per 128-sample quantum, tests call it in Node.
 */
export class EngineDsp {
  private phase = 0;
  private nextFiring = 0;
  private pulse = 0;
  private pulseDecay = 0.99;
  private clatter = 0;
  private pop = 0;
  private readonly noise: WhiteNoise;
  private readonly body: OnePole;
  private readonly exhaust1: Biquad;
  private readonly exhaust2: Biquad;
  private readonly intakeBand: Biquad;
  private readonly clatterBand: Biquad;
  private readonly dcBlock: Biquad;
  private readonly smooth: OnePole;
  private cylinderJitter = 1;

  constructor(
    private readonly sampleRate: number,
    seed: number,
  ) {
    this.noise = new WhiteNoise(seed);
    this.body = new OnePole(400, sampleRate);
    this.exhaust1 = new Biquad('bandpass', 120, 3, sampleRate);
    this.exhaust2 = new Biquad('bandpass', 320, 2.5, sampleRate);
    this.intakeBand = new Biquad('bandpass', 1200, 1.2, sampleRate);
    this.clatterBand = new Biquad('highpass', 2600, 0.8, sampleRate);
    this.dcBlock = new Biquad('highpass', 28, 0.7, sampleRate);
    this.smooth = new OnePole(9000, sampleRate);
  }

  /** Fills out[offset .. offset + n) with engine sound for these parameters. */
  render(out: Float32Array, offset: number, n: number, p: EngineDspParams): void {
    const sr = this.sampleRate;
    const cylinders = Math.max(1, Math.min(12, Math.round(p.cylinders)));
    const strokes = p.strokes >= 3 ? 4 : 2;
    const rpm = Math.max(0, p.rpm);
    // Crank cycles per second: one firing per cylinder per cycle.
    const cycleHz = rpm / 60 / (strokes === 4 ? 2 : 1);
    const pulseHz = cycleHz * cylinders;
    const rpmNorm = Math.min(1, rpm / 7000);
    const load = Math.min(1, Math.max(0, p.load));
    const throttle = Math.min(1, Math.max(0, p.throttle));

    // Per-block filter tuning (k-rate).
    this.pulseDecay = Math.exp(-1 / (Math.max(0.0012, 0.32 / Math.max(pulseHz, 1)) * sr));
    this.body.setCutoff(Math.min(5200, 160 + pulseHz * (2.4 + 2 * load)), sr);
    const ex = p.exhaustHz * (1 + 0.35 * rpmNorm);
    this.exhaust1.set('bandpass', ex, 2.6 + 2 * (1 - load), sr);
    this.exhaust2.set('bandpass', ex * 2.71, 2.2, sr);
    this.intakeBand.set('bandpass', 700 + pulseHz * 6, 1.1, sr);
    const drive = 1.2 + 2.8 * load;
    const intakeAmount = p.intake * (0.15 + 0.85 * throttle);
    const uneven = Math.min(1, Math.max(0, p.uneven));
    const cycleStep = cycleHz / sr;

    for (let i = 0; i < n; i++) {
      // Crank position over one full cycle [0, 1).
      this.phase += cycleStep;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.nextFiring = 0;
      }
      // Fire every cylinder whose slot has been reached this cycle.
      while (this.nextFiring < cylinders) {
        const k = this.nextFiring;
        const slot = (k + uneven * UNEVEN_PATTERN[k % UNEVEN_PATTERN.length] * 0.8) / cylinders;
        if (this.phase < slot) break;
        this.nextFiring++;
        this.cylinderJitter = 1 + p.rough * 0.55 * this.noise.next();
        this.pulse = CYLINDER_GAIN[k % CYLINDER_GAIN.length] * this.cylinderJitter * (0.55 + 0.45 * load);
        if (p.diesel > 0) this.clatter = p.diesel * (0.5 + 0.5 * this.noise.unit());
        if (p.crackle > 0 && this.noise.unit() < p.crackle * 0.3) this.pop = 0.8 + 0.6 * this.noise.unit();
      }
      const white = this.noise.next();
      const excitation = this.pulse * (1 + 0.35 * white * (0.4 + load));
      this.pulse *= this.pulseDecay;

      const body = this.body.process(excitation);
      const e1 = this.exhaust1.process(excitation);
      const e2 = this.exhaust2.process(excitation);
      const intake = this.intakeBand.process(
        white * intakeAmount * (0.45 + 0.55 * Math.min(1, this.pulse * 2)),
      );
      let y = body * (0.9 + 0.5 * load) + e1 * 0.9 + e2 * 0.28 + intake * 0.6;
      if (this.clatter > 1e-4) {
        y += this.clatterBand.process(white * this.clatter) * 0.5;
        this.clatter *= 0.93;
      }
      if (this.pop > 1e-4) {
        y += white * this.pop;
        this.pop *= 0.86;
      }
      y = softClip(y * drive) * 0.7;
      out[offset + i] = this.smooth.process(this.dcBlock.process(y));
    }
  }
}
