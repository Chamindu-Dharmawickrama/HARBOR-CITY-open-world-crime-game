/**
 * Engine sound model: how a vehicle's engine sounds (profile) and how the drivetrain state maps
 * onto synth parameters. Pure; the AudioWorklet (`engine-processor`) renders with `EngineDsp`.
 */

/** How an engine sounds. Content gives one per vehicle class. */
export interface EngineSoundProfile {
  /** Cylinders (1–12). */
  readonly cylinders: number;
  /** Four-strokes fire every second revolution, two-strokes every revolution. */
  readonly strokes: 2 | 4;
  /** Firing-interval irregularity 0..1 (cross-plane V8 burble, big-bang twins). */
  readonly uneven: number;
  /** Main exhaust resonance at idle (Hz); it rises up to 35 % with the revs. */
  readonly exhaustHz: number;
  /** Intake / induction roar 0..1. */
  readonly intake: number;
  /** Cycle-to-cycle jitter 0..1 (rough idle, worn engines). */
  readonly rough: number;
  /** Diesel clatter 0..1. */
  readonly diesel: number;
  /** Overrun crackle (pops on a closed throttle at high revs) 0..1. */
  readonly crackle: number;
  /** Output level (relative loudness of the class). */
  readonly level: number;
}

/** Drivetrain readout (from the vehicle telemetry; no new physics). */
export interface EngineInputs {
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  /** Throttle pedal 0..1. */
  throttle: number;
  /** Longitudinal acceleration in g (+ = speeding up). */
  accelG: number;
  /** Mid-shift (no drive torque). */
  shifting: boolean;
  engineOn: boolean;
  /** Engine health 0..1 (damage roughens the sound). */
  health: number;
  /** Selected gear (−1 reverse, 0 neutral). */
  gear: number;
}

/** Synth parameters for one engine voice (k-rate AudioParams of the worklet). */
export interface EngineVoiceParams {
  rpm: number;
  /** Firing pulses per second (for display/tests; the DSP derives it from rpm). */
  pulseHz: number;
  throttle: number;
  /** Engine load 0..1: drives distortion and exhaust weight. */
  load: number;
  rough: number;
  /** Overrun crackle amount right now. */
  crackle: number;
  /** Gearbox whine 0..1 (loud in the straight-cut reverse gear, faint under load otherwise). */
  whine: number;
  /** Output level (0 when the engine is off). */
  level: number;
}

export function createEngineVoiceParams(): EngineVoiceParams {
  return { rpm: 0, pulseHz: 0, throttle: 0, load: 0, rough: 0, crackle: 0, whine: 0, level: 0 };
}

/** Firing pulses per second: rpm/60 revolutions × cylinders, halved for four-strokes. */
export function firingFrequency(rpm: number, cylinders: number, strokes: 2 | 4): number {
  return ((Math.max(0, rpm) / 60) * cylinders) / (strokes === 4 ? 2 : 1);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Maps drivetrain state to synth parameters (writes `out`, no allocation). */
export function engineVoiceParams(
  profile: EngineSoundProfile,
  input: EngineInputs,
  out: EngineVoiceParams,
): EngineVoiceParams {
  const span = Math.max(1, input.redlineRpm - input.idleRpm);
  const rpmNorm = clamp01((input.rpm - input.idleRpm) / span);
  const throttle = clamp01(input.throttle);
  out.rpm = input.rpm;
  out.pulseHz = firingFrequency(input.rpm, profile.cylinders, profile.strokes);
  out.throttle = throttle;
  // Load: throttle that is actually pulling (acceleration), little while shifting.
  const pulling = clamp01(input.accelG / 0.35);
  let load = throttle * (0.55 + 0.45 * pulling);
  if (input.shifting) load *= 0.3;
  out.load = load;
  out.rough = clamp01(profile.rough + (1 - clamp01(input.health)) * 0.5);
  out.crackle = throttle < 0.05 && rpmNorm > 0.45 ? profile.crackle * (rpmNorm - 0.45) * 1.8 : 0;
  out.whine = input.gear < 0 ? 0.45 + 0.4 * throttle : 0.06 * load * (1 - rpmNorm * 0.5);
  // Loudness follows load more than revs: a coasting engine at 5000 rpm is far quieter than one
  // pulling at the same revs.
  out.level = input.engineOn
    ? profile.level * (0.48 + 0.52 * rpmNorm) * (0.55 + 0.45 * Math.max(load, throttle * 0.6, 0.12))
    : 0;
  return out;
}
