import { AmbiencePlayer } from './ambience/ambience-player';
import { Rng } from '../core/rng';
import { Mixer } from './mix/mixer';
import type { DrumKitKind, DrumVoice } from './music/drum-kits';
import { DRUM_VOICES } from './music/drum-kits';
import { Radio, type RadioStationSetup } from './music/radio';
import type { RadioSpeech } from './music/radio-speech';
import { createInstrumentWaves } from './music/station-deck';
import { SoundBank } from './sound-bank';
import { renderSoundLibrary } from './sound-library';
import engineWorkletUrl from './synth/engine-processor.ts?worker&url';
import type { UiSound } from './synth/ui-sounds';
import type { GunshotRecipe } from './synth/weapon-sounds';
import { BabbleVoice, createGlottalWave } from './voice/babble-voice';
import { SpeechLibrary, type SpeechCatalog } from './voice/speech-library';
import { SpeechVoice } from './voice/speech-voice';
import { EngineVoiceBank } from './voices/engine-voices';
import { SirenVoiceBank } from './voices/siren-voices';
import { playRequest, VoicePool, type PlayRequest } from './voices/voice-pool';

export interface AudioEngineConfig {
  readonly seed: number;
  /** Positional one-shots playing at once (the priority limiter's cap). */
  readonly voices: number;
  /** Vehicles with a full engine synth voice. */
  readonly engineVoices: number;
  readonly sirenVoices: number;
  /** HRTF panning inside this distance (m), equal-power beyond. */
  readonly hrtfDistance: number;
  /** Gunshot recipe per weapon id. */
  readonly gunshots: Readonly<Record<string, GunshotRecipe>>;
  readonly stations: readonly RadioStationSetup[];
  /** Rendered speech clips (null: every line is babble). */
  readonly speech: SpeechCatalog | null;
  /** The radio's speech for its talk, from the clip library (null: babble DJs). */
  readonly radioSpeech: ((library: SpeechLibrary) => RadioSpeech) | null;
}

export type AudioState = 'locked' | 'starting' | AudioContextState | 'failed';

/** Everything that needs a running context (made at unlock). */
export interface AudioParts {
  readonly ctx: AudioContext;
  readonly mixer: Mixer;
  readonly pool: VoicePool;
  readonly sirens: SirenVoiceBank;
  readonly ambience: AmbiencePlayer;
  readonly radio: Radio;
  /** Story dialogue: rendered clips (2D, voice bus) and the babble fallback for unrendered lines. */
  readonly speech: SpeechVoice;
  readonly dialogue: BabbleVoice;
  /** The rendered clips (null without a catalog). */
  readonly library: SpeechLibrary | null;
}

/**
 * The audio engine: renders the sound library at load (no context needed), then creates the
 * AudioContext on the player's first click or key press (browsers keep audio suspended until a
 * user gesture) together with the mixer, voice pool, siren and engine voices, ambience and radio.
 * Engine voices arrive a moment later, once the AudioWorklet module has loaded.
 */
export class AudioEngine {
  readonly bank = new SoundBank();
  /** Problems since boot (probe); never thrown at the game. */
  readonly errors: string[] = [];
  /** Time spent rendering the library (ms). */
  readonly renderMs: number;
  parts: AudioParts | null = null;
  engines: EngineVoiceBank | null = null;
  /** Called once the context runs (and again after the worklet loads). */
  onStarted: (() => void) | null = null;
  private failed = false;
  private worklet: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  private readonly rng: Rng;
  private readonly kits = new Map<DrumKitKind, Record<DrumVoice, AudioBuffer>>();

  constructor(readonly config: AudioEngineConfig) {
    this.rng = new Rng(config.seed ^ 0x5eed);
    const t0 = performance.now();
    renderSoundLibrary(this.bank, config.seed, config.gunshots);
    this.renderMs = performance.now() - t0;
  }

  get state(): AudioState {
    if (this.failed) return 'failed';
    if (!this.parts) return 'locked';
    return this.parts.ctx.state;
  }

  get running(): boolean {
    return this.parts !== null && this.parts.ctx.state === 'running';
  }

  get workletState(): string {
    return this.worklet;
  }

  /** Creates (first call) or resumes the context. Call from a user gesture handler. */
  unlock(): void {
    if (this.failed) return;
    try {
      if (!this.parts) this.parts = this.build();
      const ctx = this.parts.ctx;
      if (ctx.state !== 'running') ctx.resume().catch((error: unknown) => this.fail('resume', error));
      if (this.worklet === 'idle') this.loadWorklet(ctx, this.parts.mixer);
    } catch (error) {
      this.fail('start', error);
      this.failed = true;
    }
  }

  /** Suspends (tab hidden) or resumes the context; no-op before unlock. */
  setSuspended(suspended: boolean): void {
    const ctx = this.parts?.ctx;
    if (!ctx || ctx.state === 'closed') return;
    if (suspended && ctx.state === 'running')
      ctx.suspend().catch((error: unknown) => this.fail('suspend', error));
    else if (!suspended && ctx.state === 'suspended')
      ctx.resume().catch((error: unknown) => this.fail('resume', error));
  }

  /** Listener pose: position and forward/up vectors (unit). */
  setListener(
    x: number,
    y: number,
    z: number,
    fx: number,
    fy: number,
    fz: number,
    ux: number,
    uy: number,
    uz: number,
  ): void {
    const parts = this.parts;
    if (!parts) return;
    parts.pool.setListener(x, y, z);
    const l = parts.ctx.listener;
    if (l.positionX) {
      l.positionX.value = x;
      l.positionY.value = y;
      l.positionZ.value = z;
      l.forwardX.value = fx;
      l.forwardY.value = fy;
      l.forwardZ.value = fz;
      l.upX.value = ux;
      l.upY.value = uy;
      l.upZ.value = uz;
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  /** Per render frame: frees finished voices, schedules radio notes. */
  update(frameSeconds: number): void {
    const parts = this.parts;
    if (!parts || parts.ctx.state !== 'running') return;
    parts.pool.update();
    parts.radio.update(frameSeconds);
  }

  /** Plays a filled request (see `playRequest`); −1 if dropped or not started. */
  play(request: PlayRequest): number {
    const parts = this.parts;
    if (!parts || parts.ctx.state !== 'running') return -1;
    return parts.pool.play(request);
  }

  /** A 2D user-interface cue. */
  ui(cue: UiSound, gain = 0.6): void {
    if (!this.bank.has(`ui:${cue}`)) return;
    const req = playRequest(this.bank.get(`ui:${cue}`), 'ui');
    req.spatial = false;
    req.gain = gain;
    req.priority = 90;
    req.wet = 0;
    this.play(req);
  }

  /** The audio clock (s); 0 before unlock. */
  get now(): number {
    return this.parts?.ctx.currentTime ?? 0;
  }

  /** A random variant index for `name` (load-seeded stream; never Math.random). */
  variant(name: string): number {
    return this.rng.int(0, Math.max(1, this.bank.variants(name)));
  }

  private build(): AudioParts {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    ctx.addEventListener('statechange', () => {
      if (ctx.state === 'running') this.onStarted?.();
    });
    const mixer = new Mixer(ctx, this.config.seed);
    const pool = new VoicePool(ctx, mixer, this.config.voices, this.config.hrtfDistance);
    const sirens = new SirenVoiceBank(ctx, mixer, this.config.sirenVoices);
    const ambience = new AmbiencePlayer(mixer, ctx, this.bank, pool, new Rng(this.config.seed ^ 0xa3b1));
    const glottal = createGlottalWave(ctx);
    const noise = this.bank.get('noise');
    const library = this.config.speech ? new SpeechLibrary(ctx, this.config.speech) : null;
    const radio = new Radio(
      ctx,
      mixer,
      this.config.stations,
      { staticNoise: this.bank.get('loop:static'), crackle: this.bank.get('loop:crackle'), noise },
      (kind) => this.kit(kind),
      createInstrumentWaves(ctx),
      glottal,
      library && this.config.radioSpeech ? this.config.radioSpeech(library) : null,
    );
    const dialogue = new BabbleVoice(ctx, mixer.input.voice, noise, glottal, 0.12);
    const speech = new SpeechVoice(ctx, mixer.input.voice, mixer.send.voice);
    sirens.start();
    ambience.start();
    radio.start();
    dialogue.start();
    return { ctx, mixer, pool, sirens, ambience, radio, speech, dialogue, library };
  }

  private kit(kind: DrumKitKind): Readonly<Record<DrumVoice, AudioBuffer>> {
    let kit = this.kits.get(kind);
    if (!kit) {
      kit = {} as Record<DrumVoice, AudioBuffer>;
      for (const voice of DRUM_VOICES) kit[voice] = this.bank.get(`drum:${kind}:${voice}`);
      this.kits.set(kind, kit);
    }
    return kit;
  }

  private loadWorklet(ctx: AudioContext, mixer: Mixer): void {
    if (!('audioWorklet' in ctx)) {
      this.worklet = 'failed';
      this.errors.push('AudioWorklet unsupported: engines are silent');
      return;
    }
    this.worklet = 'loading';
    ctx.audioWorklet
      .addModule(engineWorkletUrl)
      .then(() => {
        this.engines = new EngineVoiceBank(
          ctx,
          mixer,
          this.config.engineVoices,
          this.config.seed,
          {
            squeal: this.bank.get('loop:squeal'),
            wash: this.bank.get('loop:wash'),
            road: this.bank.get('loop:road'),
            bed: this.bank.get('loop:trafficBed'),
          },
          this.config.hrtfDistance,
        );
        this.engines.start();
        this.worklet = 'ready';
        if (ctx.state === 'running') this.onStarted?.();
      })
      .catch((error: unknown) => {
        this.worklet = 'failed';
        this.fail('worklet', error);
      });
  }

  private fail(stage: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.errors.length < 20) this.errors.push(`${stage}: ${message}`);
    console.warn(`[audio] ${stage}: ${message}`);
  }
}
