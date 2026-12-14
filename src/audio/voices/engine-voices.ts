import type { Mixer } from '../mix/mixer';
import {
  airAbsorptionCutoff,
  distanceGain,
  occlusionTarget,
  type OcclusionTarget,
} from '../spatial/attenuation';
import type { EngineSoundProfile, EngineVoiceParams } from '../synth/engine-model';
import { ENGINE_PARAMS, ENGINE_PROCESSOR, type EngineParamName } from '../synth/engine-worklet-params';
import { LoopVoice } from './loop-voice';

/** Per-frame tyre and water layers of one engine voice. */
export interface VehicleLayers {
  /** Tyre squeal 0..1. */
  squeal: number;
  /** Boat wash 0..1. */
  wash: number;
  /** Tyre road roar 0..1. */
  road: number;
  /** Vehicle speed (m/s): the road roar's pitch and brightness. */
  speed: number;
}

/** Audible range of an engine (m). */
export const ENGINE_RANGE = 140;

class EngineVoice {
  readonly node: AudioWorkletNode;
  readonly params: Record<EngineParamName, AudioParam>;
  readonly filter: BiquadFilterNode;
  readonly panner: PannerNode;
  readonly out: GainNode;
  readonly wet: GainNode;
  readonly squeal: LoopVoice;
  readonly wash: LoopVoice;
  readonly road: LoopVoice;
  /** Who owns the slot (vehicle id, −1 free). */
  key = -1;
  /** Smoothed occlusion 0..1. */
  blocked = 0;
  distance = 0;

  constructor(
    ctx: AudioContext,
    mixer: Mixer,
    seed: number,
    buffers: { squeal: AudioBuffer; wash: AudioBuffer; road: AudioBuffer },
  ) {
    this.node = new AudioWorkletNode(ctx, ENGINE_PROCESSOR, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { seed },
    });
    const params = {} as Record<EngineParamName, AudioParam>;
    for (const [name] of ENGINE_PARAMS) {
      const param = this.node.parameters.get(name);
      if (!param) throw new Error(`engine worklet lacks parameter ${name}`);
      params[name] = param;
    }
    this.params = params;
    this.filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 20000, Q: 0.5 });
    this.panner = new PannerNode(ctx, {
      panningModel: 'equalpower',
      distanceModel: 'linear',
      rolloffFactor: 0,
      refDistance: 1,
      maxDistance: 10000,
    });
    this.out = new GainNode(ctx, { gain: 0 });
    this.wet = new GainNode(ctx, { gain: 0.12 });
    this.node.connect(this.filter).connect(this.panner).connect(this.out).connect(mixer.input.vehicles);
    this.out.connect(this.wet).connect(mixer.send.vehicles);
    this.squeal = new LoopVoice(ctx, mixer, buffers.squeal, 'vehicles', {
      positional: true,
      offset: seed % 7,
      wet: 0.15,
    });
    this.wash = new LoopVoice(ctx, mixer, buffers.wash, 'vehicles', {
      positional: true,
      offset: seed % 5,
      wet: 0.1,
    });
    this.road = new LoopVoice(ctx, mixer, buffers.road, 'vehicles', {
      positional: true,
      offset: seed % 3,
      wet: 0.12,
    });
  }
}

const occluded: OcclusionTarget = { cutoff: 20000, gain: 1 };

/**
 * Full engine voices for the nearest few vehicles (AudioWorklet synth each, with tyre squeal and
 * boat wash loops), plus one shared traffic bed for every other running vehicle. The game picks
 * who gets a voice; this class only renders what it is told.
 */
export class EngineVoiceBank {
  private readonly voices: EngineVoice[] = [];
  private readonly bed: LoopVoice;
  private readonly ctx: AudioContext;

  constructor(
    ctx: AudioContext,
    mixer: Mixer,
    count: number,
    seed: number,
    buffers: { squeal: AudioBuffer; wash: AudioBuffer; road: AudioBuffer; bed: AudioBuffer },
    private readonly hrtfDistance: number,
  ) {
    this.ctx = ctx;
    for (let i = 0; i < count; i++)
      this.voices.push(new EngineVoice(ctx, mixer, (seed + i * 977) >>> 0, buffers));
    this.bed = new LoopVoice(ctx, mixer, buffers.bed, 'vehicles', { positional: false, wet: 0.2 });
  }

  get size(): number {
    return this.voices.length;
  }

  start(): void {
    for (const v of this.voices) {
      v.squeal.start();
      v.wash.start();
      v.road.start();
    }
    this.bed.start();
  }

  keyOf(slot: number): number {
    return this.voices[slot]?.key ?? -1;
  }

  /** Index of the slot owned by `key`, or −1. */
  slotOf(key: number): number {
    for (let i = 0; i < this.voices.length; i++) if (this.voices[i].key === key) return i;
    return -1;
  }

  activeCount(): number {
    let n = 0;
    for (const v of this.voices) if (v.key >= 0) n++;
    return n;
  }

  /** Gives slot `slot` to vehicle `key` with its engine profile. */
  assign(slot: number, key: number, profile: EngineSoundProfile): void {
    const v = this.voices[slot];
    if (!v) return;
    v.key = key;
    v.blocked = 0;
    const t = this.ctx.currentTime;
    const p = v.params;
    p.cylinders.setValueAtTime(profile.cylinders, t);
    p.strokes.setValueAtTime(profile.strokes, t);
    p.uneven.setValueAtTime(profile.uneven, t);
    p.exhaustHz.setValueAtTime(profile.exhaustHz, t);
    p.intake.setValueAtTime(profile.intake, t);
    p.diesel.setValueAtTime(profile.diesel, t);
  }

  release(slot: number): void {
    const v = this.voices[slot];
    if (!v) return;
    v.key = -1;
    v.params.level.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    v.squeal.setLevel(0, 0.05);
    v.wash.setLevel(0, 0.05);
    v.road.setLevel(0, 0.05);
  }

  /**
   * Per frame for an assigned slot: position, listener distance, synth parameters, tyre and
   * water layers and the occlusion target (0..1 blocked).
   */
  update(
    slot: number,
    x: number,
    y: number,
    z: number,
    distance: number,
    params: EngineVoiceParams,
    layers: VehicleLayers,
    blocked: number,
    dt: number,
  ): void {
    const v = this.voices[slot];
    if (!v || v.key < 0) return;
    const t = this.ctx.currentTime;
    v.distance = distance;
    v.blocked += (blocked - v.blocked) * Math.min(1, dt * 6);
    occlusionTarget(v.blocked, occluded);
    const gain = distanceGain(distance, ENGINE_RANGE, 3) * occluded.gain;
    const cutoff = Math.min(airAbsorptionCutoff(distance), occluded.cutoff);
    v.panner.positionX.value = x;
    v.panner.positionY.value = y;
    v.panner.positionZ.value = z;
    // HRTF only near the listener (hysteresis keeps it from flipping).
    if (v.panner.panningModel === 'HRTF' && distance > this.hrtfDistance * 1.4)
      v.panner.panningModel = 'equalpower';
    else if (v.panner.panningModel !== 'HRTF' && distance < this.hrtfDistance) v.panner.panningModel = 'HRTF';
    v.filter.frequency.setTargetAtTime(cutoff, t, 0.05);
    v.out.gain.setTargetAtTime(gain, t, 0.04);
    const p = v.params;
    p.rpm.setTargetAtTime(params.rpm, t, 0.02);
    p.throttle.setTargetAtTime(params.throttle, t, 0.03);
    p.load.setTargetAtTime(params.load, t, 0.05);
    p.rough.setTargetAtTime(params.rough, t, 0.2);
    p.crackle.setTargetAtTime(params.crackle, t, 0.05);
    p.whine.setTargetAtTime(params.whine, t, 0.08);
    p.level.setTargetAtTime(params.level, t, 0.05);
    const { squeal, wash, road, speed } = layers;
    v.squeal.setPosition(x, y, z);
    v.squeal.setLevel(squeal * gain * 0.55, 0.04);
    v.squeal.setRate(0.85 + 0.3 * squeal, 0.1);
    v.wash.setPosition(x, y, z);
    v.wash.setLevel(wash * gain * 0.6, 0.1);
    v.road.setPosition(x, y, z);
    v.road.setLevel(road * gain * 0.5, 0.12);
    v.road.setRate(0.7 + Math.min(0.6, speed / 60), 0.15);
    v.road.setFilter(Math.min(cutoff, 900 + speed * 90), 0.15);
  }

  /** The shared bed for everything without a full voice (0..1). */
  setBed(level: number): void {
    this.bed.setLevel(level, 0.4);
  }

  get bedLevel(): number {
    return this.bed.currentLevel;
  }
}
