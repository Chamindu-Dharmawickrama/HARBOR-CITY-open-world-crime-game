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
  /** Gearbox whine 0..1 (straight-cut reverse, loaded low gears); its pitch follows the revs. */
  whine: number;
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
    whine: 0,
  };
}

/** Fixed firing-interval offsets (fractions of one interval) that `uneven` scales. */
const UNEVEN_PATTERN = [0, 0.42, -0.18, 0.3, -0.36, 0.22, -0.08, 0.12, -0.26, 0.34, -0.14, 0.05];
/** Fixed per-cylinder strength differences (a real engine is never perfectly balanced). */
const CYLINDER_GAIN = [1, 0.9, 1.07, 0.95, 1.03, 0.88, 1.1, 0.97, 1.02, 0.92, 1.05, 0.94];
/** Longest pipe delay in samples (exhaustHz ≥ 20 Hz at ≤ 48 kHz needs 1200). */
const PIPE_SIZE = 2048;
const PIPE_MASK = PIPE_SIZE - 1;
/** Gear teeth per crank revolution heard as whine. */
const WHINE_ORDER = 9.5;
const TWO_PI = Math.PI * 2;

/**
 * Open-ended pipe as a waveguide: the pressure wave travels to the open end and back inverted,
 * losing highs on the way. Resonances sit at odd multiples of 1 / (2 · delay), fixed by the
 * pipe's length (not the revs), so the firing harmonics swell and fade as they sweep through
 * them: the boom and drone of a real exhaust.
 */
class Pipe {
  private readonly buffer = new Float32Array(PIPE_SIZE);
  private write = 0;
  private delay = 100;
  private reflect = 0.7;
  private readonly damp: OnePole;

  constructor(sampleRate: number) {
    this.damp = new OnePole(2600, sampleRate);
  }

  tune(resonanceHz: number, reflect: number, dampHz: number, sampleRate: number): void {
    this.delay = Math.min(PIPE_SIZE - 2, Math.max(2, sampleRate / (2 * Math.max(resonanceHz, 10))));
    this.reflect = reflect;
    this.damp.setCutoff(dampHz, sampleRate);
  }

  process(x: number): number {
    const read = this.write - this.delay;
    const i0 = Math.floor(read);
    const f = read - i0;
    const a = this.buffer[i0 & PIPE_MASK];
    const b = this.buffer[(i0 + 1) & PIPE_MASK];
    const back = this.damp.process(a + (b - a) * f);
    let y = x - this.reflect * back;
    if (Math.abs(y) < 1e-20) y = 0;
    this.buffer[this.write & PIPE_MASK] = y;
    this.write = (this.write + 1) & 0x3fffffff;
    return y;
  }
}

/**
 * Engine synth. Each cylinder firing releases a shaped exhaust pressure pulse (fast rise, decay
 * set by the crank angle the valve stays open, sharper under load) carrying combustion noise.
 * The pulses run through the header pipe and the muffler (waveguides with fixed resonances) and
 * a low-passed body path for the thump; intake roar opens with the throttle; valve-train ticks,
 * diesel clatter, overrun pops, gearbox whine and a slowly wandering idle complete it. Load
 * drives brightness and saturation. Pure and allocation-free; the AudioWorklet calls `render`
 * once per 128-sample quantum, tests call it in Node.
 */
export class EngineDsp {
  private phase = 0;
  private nextFiring = 0;
  /** Pulse = slow − fast exponential (a rise, then the blow-down decay); overlapping pulses sum. */
  private pulseSlow = 0;
  private pulseFast = 0;
  private slowDecay = 0.99;
  private fastDecay = 0.9;
  private clatter = 0;
  private tick = 0;
  private pop = 0;
  private wander = 0;
  private whinePhase = 0;
  private readonly noise: WhiteNoise;
  private readonly body: OnePole;
  private readonly body2: OnePole;
  private readonly grit: Biquad;
  private readonly header: Pipe;
  private readonly muffler: Pipe;
  private readonly intakeBand: Biquad;
  private readonly intakeLow: OnePole;
  private readonly clatterBand: Biquad;
  private readonly tickBand: Biquad;
  private readonly dcBlock: Biquad;
  private readonly smooth: OnePole;
  private cylinderJitter = 1;

  constructor(
    private readonly sampleRate: number,
    seed: number,
  ) {
    this.noise = new WhiteNoise(seed);
    this.body = new OnePole(400, sampleRate);
    this.body2 = new OnePole(400, sampleRate);
    this.grit = new Biquad('lowpass', 2000, 0.7, sampleRate);
    this.header = new Pipe(sampleRate);
    this.muffler = new Pipe(sampleRate);
    this.intakeBand = new Biquad('bandpass', 1200, 1.2, sampleRate);
    this.intakeLow = new OnePole(500, sampleRate);
    this.clatterBand = new Biquad('highpass', 2600, 0.8, sampleRate);
    this.tickBand = new Biquad('bandpass', 4200, 2.5, sampleRate);
    this.dcBlock = new Biquad('highpass', 26, 0.7, sampleRate);
    this.smooth = new OnePole(11000, sampleRate);
  }

  /** Fills out[offset .. offset + n) with engine sound for these parameters. */
  render(out: Float32Array, offset: number, n: number, p: EngineDspParams): void {
    const sr = this.sampleRate;
    const cylinders = Math.max(1, Math.min(12, Math.round(p.cylinders)));
    const strokes = p.strokes >= 3 ? 4 : 2;
    const load = Math.min(1, Math.max(0, p.load));
    const throttle = Math.min(1, Math.max(0, p.throttle));
    const rough = Math.min(1, Math.max(0, p.rough));
    const baseRpm = Math.max(0, p.rpm);
    const rpmNorm = Math.min(1, baseRpm / 7000);

    // A real idle never sits still: the revs wander by a percent or two (more when rough).
    this.wander += (this.noise.next() - this.wander) * 0.02;
    const idleness = (1 - rpmNorm) * (1 - rpmNorm);
    const rpm = baseRpm * (1 + this.wander * idleness * (0.2 + 0.6 * rough));

    // Crank cycles per second: one firing per cylinder per cycle.
    const cycleHz = rpm / 60 / (strokes === 4 ? 2 : 1);
    const pulseHz = cycleHz * cylinders;

    // Per-block tuning (k-rate). The blow-down lasts a fixed share of the firing interval; load
    // sharpens its front (more harmonics: the rasp of an engine working hard).
    const width = Math.min(0.012, Math.max(0.0006, 0.3 / Math.max(pulseHz, 1)));
    const rise = width * (0.32 - 0.24 * load);
    this.slowDecay = Math.exp(-1 / (width * sr));
    this.fastDecay = Math.exp(-1 / (Math.max(0.00004, rise) * sr));
    const bodyHz = Math.min(1800, 110 + pulseHz * 2.2);
    this.body.setCutoff(bodyHz, sr);
    this.body2.setCutoff(bodyHz, sr);
    this.grit.set('lowpass', 900 + 3800 * load + 1200 * rpmNorm, 0.7, sr);
    // Hot gas speeds sound up: the pipe resonances climb a little with revs and load.
    const hot = 1 + 0.1 * rpmNorm + 0.05 * load;
    const ex = p.exhaustHz * hot;
    this.header.tune(ex, 0.62 + 0.12 * (1 - load), 1800 + 2200 * load, sr);
    this.muffler.tune(ex * 2.71, 0.5, 1400 + 1600 * load, sr);
    this.intakeBand.set('bandpass', 500 + pulseHz * 5, 1.3, sr);
    this.intakeLow.setCutoff(260 + 500 * throttle, sr);
    const drive = 1 + 2.4 * load;
    const intakeAmount = p.intake * (0.08 + 0.92 * throttle * throttle);
    const uneven = Math.min(1, Math.max(0, p.uneven));
    const cycleStep = cycleHz / sr;
    const pulseGain = 0.6 + 0.4 * load;
    const tickAmount = (0.05 + 0.1 * rpmNorm) * (1 - p.diesel * 0.5);
    const whine = Math.min(1, Math.max(0, p.whine));
    const whineStep = (TWO_PI * (rpm / 60) * WHINE_ORDER) / sr;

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
        const slot = (k + uneven * UNEVEN_PATTERN[k % UNEVEN_PATTERN.length]) / cylinders;
        if (this.phase < slot) break;
        this.nextFiring++;
        this.cylinderJitter = 1 + rough * 0.6 * this.noise.next();
        const amp = CYLINDER_GAIN[k % CYLINDER_GAIN.length] * this.cylinderJitter * pulseGain;
        this.pulseSlow += amp;
        this.pulseFast += amp;
        this.tick = tickAmount * (0.6 + 0.4 * this.noise.unit());
        if (p.diesel > 0) this.clatter = p.diesel * (0.5 + 0.5 * this.noise.unit());
        if (p.crackle > 0 && this.noise.unit() < p.crackle * 0.3) this.pop = 0.8 + 0.6 * this.noise.unit();
      }
      const pulse = this.pulseSlow - this.pulseFast;
      this.pulseSlow *= this.slowDecay;
      this.pulseFast *= this.fastDecay;

      const white = this.noise.next();
      // Combustion turbulence rides on each pulse.
      const excitation = pulse + this.grit.process(white) * pulse * (0.5 + 1.1 * load);

      const body = this.body2.process(this.body.process(excitation));
      const pipe = this.muffler.process(this.header.process(excitation) * 0.7) * 0.8;
      const intake =
        this.intakeBand.process(white) * intakeAmount * (0.35 + 0.65 * Math.min(1, pulse * 2)) +
        this.intakeLow.process(white) * intakeAmount * 0.9;
      let y = body * (2 + 0.4 * load) + pipe * 1.2 + intake * 0.55;
      if (this.tick > 1e-4) {
        y += this.tickBand.process(white * this.tick);
        this.tick *= 0.82;
      }
      if (this.clatter > 1e-4) {
        y += this.clatterBand.process(white * this.clatter) * 0.5;
        this.clatter *= 0.93;
      }
      if (this.pop > 1e-4) {
        y += white * this.pop;
        this.pop *= 0.86;
      }
      if (whine > 0) {
        this.whinePhase += whineStep;
        if (this.whinePhase > TWO_PI) this.whinePhase -= TWO_PI;
        y += whine * 0.07 * (Math.sin(this.whinePhase) + 0.3 * Math.sin(2 * this.whinePhase));
      }
      y = softClip(y * drive) * 0.7;
      out[offset + i] = this.smooth.process(this.dcBlock.process(y));
    }
  }
}
