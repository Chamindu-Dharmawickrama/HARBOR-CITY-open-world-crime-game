import { AUDIO_BUSES, type AudioBusName } from '../buses';
import { REVERB_SPACES, renderImpulseResponse, type ReverbSpace } from './impulse-response';

/** Under water: low-pass corner (Hz) and level of the world and radio. */
export const MUFFLE = { frequency: 480, gain: 0.7 } as const;
const DAZED = { frequency: 650, gain: 0.55 } as const;

/** Buses that go quiet while the game is paused. */
const WORLD_BUSES: ReadonlySet<AudioBusName> = new Set(['sfx', 'vehicles', 'voice', 'ambience']);

/** Beds lowered while story dialogue plays (gain; ~−3.5 dB), so words sit on top of the city. */
export const DIALOGUE_DUCK: Readonly<Partial<Record<AudioBusName, number>>> = {
  ambience: 0.67,
  vehicles: 0.7,
};

export interface ReverbWeights {
  street: number;
  tunnel: number;
  interior: number;
}

/**
 * The mix: per-bus dry inputs and reverb sends (both at the bus volume), three procedural
 * reverbs crossfaded by the listener's surroundings, groups (world, radio + music, ui) for
 * pausing, then a master compressor, a brick-wall-ish limiter and the master volume.
 *
 *   voice ─dry─▶ input[bus] ─▶ group ─▶ (muffle) ─▶ preMaster ─▶ compressor ─▶ limiter ─▶ master ─▶ out
 *   voice ─wet─▶ send[bus] ─▶ reverb (street | tunnel | interior) ─▶ world group
 *
 * The world and radio groups pass a low-pass "muffle" that closes while the listener is under water.
 */
export class Mixer {
  readonly input: Record<AudioBusName, GainNode>;
  readonly send: Record<AudioBusName, GainNode>;
  readonly compressor: DynamicsCompressorNode;
  readonly limiter: DynamicsCompressorNode;
  private readonly world: GainNode;
  private readonly radio: GainNode;
  private readonly ui: GainNode;
  private readonly preMaster: GainNode;
  private readonly muffle: BiquadFilterNode;
  private readonly muffleGain: GainNode;
  private underwater = false;
  private dazed = false;
  /** Time in which the dull sound opens again (s). */
  private clears = 0.12;
  private readonly master: GainNode;
  private readonly reverbIn: GainNode;
  private readonly reverbMix: Record<ReverbSpace, GainNode>;
  private readonly reverbWeights: ReverbWeights = { street: 1, tunnel: 0, interior: 0 };
  private readonly volumes = new Map<AudioBusName, number>();
  private readonly muted = new Map<AudioBusName, boolean>();
  private masterVolume = 1;
  private masterMuted = false;
  private paused = false;
  private readonly duckGains: Partial<Record<AudioBusName, GainNode>> = {};
  private ducked = false;
  private meters: Record<AudioBusName, AnalyserNode> | null = null;
  private meterData: Float32Array<ArrayBuffer> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    seed: number,
  ) {
    const gain = (value = 1): GainNode => new GainNode(ctx, { gain: value });
    this.world = gain();
    this.radio = gain();
    this.ui = gain();
    this.preMaster = gain(0.9);
    this.compressor = new DynamicsCompressorNode(ctx, {
      threshold: -18,
      knee: 12,
      ratio: 3,
      attack: 0.006,
      release: 0.25,
    });
    this.limiter = new DynamicsCompressorNode(ctx, {
      threshold: -2,
      knee: 0,
      ratio: 20,
      attack: 0.001,
      release: 0.08,
    });
    this.master = gain();
    this.muffle = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: this.openFrequency, Q: 0.5 });
    this.muffleGain = gain();
    this.muffle.connect(this.muffleGain).connect(this.preMaster);
    this.world.connect(this.muffle);
    this.radio.connect(this.muffle);
    this.ui.connect(this.preMaster);
    this.preMaster
      .connect(this.compressor)
      .connect(this.limiter)
      .connect(this.master)
      .connect(ctx.destination);

    this.reverbIn = gain();
    const mix = {} as Record<ReverbSpace, GainNode>;
    // The space weights sit before each convolver: a space at weight 0 gets silent input, and
    // the browser stops running a convolver once its input has been silent for its tail.
    REVERB_SPACES.forEach((space, i) => {
      const [left, right] = renderImpulseResponse(space, ctx.sampleRate, (seed + i * 7919) >>> 0);
      const buffer = ctx.createBuffer(2, left.length, ctx.sampleRate);
      buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
      const convolver = new ConvolverNode(ctx, { buffer });
      mix[space] = gain(space === 'street' ? 1 : 0);
      this.reverbIn.connect(mix[space]).connect(convolver).connect(this.world);
    });
    this.reverbMix = mix;

    const input = {} as Record<AudioBusName, GainNode>;
    const send = {} as Record<AudioBusName, GainNode>;
    for (const bus of AUDIO_BUSES) {
      const group = WORLD_BUSES.has(bus)
        ? this.world
        : bus === 'radio' || bus === 'music'
          ? this.radio
          : this.ui;
      input[bus] = gain();
      if (DIALOGUE_DUCK[bus] !== undefined) {
        const duck = gain();
        input[bus].connect(duck).connect(group);
        this.duckGains[bus] = duck;
      } else input[bus].connect(group);
      send[bus] = gain();
      if (WORLD_BUSES.has(bus)) send[bus].connect(this.reverbIn);
      this.volumes.set(bus, 1);
      this.muted.set(bus, false);
    }
    this.input = input;
    this.send = send;
  }

  setBus(bus: AudioBusName, volume: number, muted: boolean): void {
    this.volumes.set(bus, volume);
    this.muted.set(bus, muted);
    const value = muted ? 0 : Math.max(0, Math.min(1, volume));
    const t = this.ctx.currentTime;
    this.input[bus].gain.setTargetAtTime(value, t, 0.03);
    this.send[bus].gain.setTargetAtTime(value, t, 0.03);
  }

  busVolume(bus: AudioBusName): number {
    return this.muted.get(bus) === true ? 0 : (this.volumes.get(bus) ?? 1);
  }

  /** The gain a bus applies right now (follows the volume glide). */
  busGain(bus: AudioBusName): number {
    return this.input[bus].gain.value;
  }

  /** Dev and tests: taps every bus after its volume with an analyser (once; adds no sound). */
  startMeters(): void {
    if (this.meters) return;
    const meters = {} as Record<AudioBusName, AnalyserNode>;
    for (const bus of AUDIO_BUSES) {
      meters[bus] = new AnalyserNode(this.ctx, { fftSize: 2048 });
      this.input[bus].connect(meters[bus]);
    }
    this.meters = meters;
    this.meterData = new Float32Array(2048);
  }

  /** RMS of a bus over the last 2048 samples after its volume, or −1 without meters. */
  busLevel(bus: AudioBusName): number {
    const meter = this.meters?.[bus];
    const data = this.meterData;
    if (!meter || !data) return -1;
    meter.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    return Math.sqrt(sum / data.length);
  }

  setMaster(volume: number, muted: boolean): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    this.masterMuted = muted;
    this.master.gain.setTargetAtTime(muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.03);
  }

  get isMuted(): boolean {
    return this.masterMuted;
  }

  /** Paused: world sounds fade out, the radio and its music duck, UI sounds stay. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    const t = this.ctx.currentTime;
    this.world.gain.setTargetAtTime(paused ? 0 : 1, t, 0.08);
    this.radio.gain.setTargetAtTime(paused ? 0.45 : 1, t, 0.08);
  }

  /** Story dialogue started or ended: the beds dip quickly and come back slowly. */
  setDialogueDuck(on: boolean): void {
    if (on === this.ducked) return;
    this.ducked = on;
    const t = this.ctx.currentTime;
    for (const bus of AUDIO_BUSES) {
      const g = this.duckGains[bus];
      if (g) g.gain.setTargetAtTime(on ? (DIALOGUE_DUCK[bus] ?? 1) : 1, t, on ? 0.05 : 0.35);
    }
  }

  get dialogueDucked(): boolean {
    return this.ducked;
  }

  private get openFrequency(): number {
    return this.ctx.sampleRate * 0.49;
  }

  /** Under water: the world and the radio come through dull and quieter (UI sounds stay clear). */
  setUnderwater(on: boolean): void {
    if (on === this.underwater) return;
    this.underwater = on;
    this.setMuffle();
  }

  /** Dazed by a blow: dull as well, and it clears slowly. */
  setDazed(on: boolean): void {
    if (on === this.dazed) return;
    this.dazed = on;
    this.setMuffle();
  }

  private setMuffle(): void {
    const { underwater, dazed, muffle, muffleGain } = this;
    const how = underwater ? MUFFLE : dazed ? DAZED : null;
    const t = this.ctx.currentTime;
    muffle.frequency.setTargetAtTime(how?.frequency ?? this.openFrequency, t, how ? 0.04 : this.clears);
    muffleGain.gain.setTargetAtTime(how?.gain ?? 1, t, how ? 0.06 : this.clears / 2);
    this.clears = dazed ? 0.6 : 0.12;
  }

  get isUnderwater(): boolean {
    return this.underwater;
  }

  /** Crossfades the reverbs (weights need not sum to 1; below 0.02 a space is switched off). */
  setReverb(weights: ReverbWeights): void {
    const t = this.ctx.currentTime;
    for (const space of REVERB_SPACES) {
      const w = weights[space] < 0.02 ? 0 : weights[space];
      this.reverbWeights[space] = w;
      this.reverbMix[space].gain.setTargetAtTime(w, t, 0.25);
    }
  }

  /** Current reverb weights (probe). */
  get reverb(): Readonly<ReverbWeights> {
    return this.reverbWeights;
  }
}
