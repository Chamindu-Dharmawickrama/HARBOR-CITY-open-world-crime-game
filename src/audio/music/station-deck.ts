import type { DrumKitKind, DrumVoice } from './drum-kits';
import type { MusicTrack } from './music-style';
import type { Song } from './song-generator';
import { midiToHz } from './theory';

/** A tonal instrument: oscillator(s) through an envelope and a filter. */
export interface SynthPatch {
  readonly wave: OscillatorType | 'epiano' | 'organ' | 'reed';
  /** Second oscillator detune in cents (0: one oscillator). */
  readonly detune: number;
  readonly attack: number;
  readonly decay: number;
  readonly sustain: number;
  readonly release: number;
  /** Low-pass cutoff (Hz) and resonance. */
  readonly cutoff: number;
  readonly q: number;
  readonly level: number;
  /** Echo send 0..1. */
  readonly echo: number;
  /** Notes at once (envelope pool size). */
  readonly voices: number;
}

/** How a station sounds: drum kit, four synth patches, echo and tone. */
export interface StationSound {
  readonly kit: DrumKitKind;
  readonly drumLevel: number;
  readonly drumEcho: Readonly<Record<DrumVoice, number>>;
  readonly bass: SynthPatch;
  readonly chord: SynthPatch;
  readonly lead: SynthPatch;
  readonly arp: SynthPatch;
  /** Echo time in beats, feedback 0..1, and its low-pass (Hz). */
  readonly echo: { readonly beats: number; readonly feedback: number; readonly tone: number };
  /** Output low-pass (Hz): lo-fi stations are darker. */
  readonly tone: number;
  /** Vinyl crackle level 0..1. */
  readonly crackle: number;
}

/** Fixed-size record of sounding sources so a re-tune can cut them. */
class LiveSources {
  private readonly nodes: (AudioScheduledSourceNode | null)[];
  private readonly ends: Float64Array;
  private next = 0;

  constructor(size: number) {
    this.nodes = new Array<AudioScheduledSourceNode | null>(size).fill(null);
    this.ends = new Float64Array(size);
  }

  add(node: AudioScheduledSourceNode, end: number): void {
    this.nodes[this.next] = node;
    this.ends[this.next] = end;
    this.next = (this.next + 1) % this.nodes.length;
  }

  stopAll(at: number): void {
    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      if (node && this.ends[i] > at) node.stop(at);
      this.nodes[i] = null;
    }
  }
}

class Instrument {
  private readonly envelopes: GainNode[] = [];
  private nextEnvelope = 0;
  private readonly wave: PeriodicWave | null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly patch: SynthPatch,
    output: AudioNode,
    echo: AudioNode,
    waves: Readonly<Record<'epiano' | 'organ' | 'reed', PeriodicWave>>,
  ) {
    const filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: patch.cutoff, Q: patch.q });
    const level = new GainNode(ctx, { gain: patch.level });
    filter.connect(level).connect(output);
    if (patch.echo > 0) level.connect(new GainNode(ctx, { gain: patch.echo })).connect(echo);
    for (let i = 0; i < patch.voices; i++) {
      const env = new GainNode(ctx, { gain: 0 });
      env.connect(filter);
      this.envelopes.push(env);
    }
    this.wave =
      patch.wave === 'epiano' || patch.wave === 'organ' || patch.wave === 'reed' ? waves[patch.wave] : null;
  }

  /** One note at context time `t` for `seconds` (one or two fresh oscillators, a pooled envelope). */
  play(t: number, midi: number, seconds: number, velocity: number, live: LiveSources): void {
    const p = this.patch;
    const env = this.envelopes[this.nextEnvelope];
    this.nextEnvelope = (this.nextEnvelope + 1) % this.envelopes.length;
    const g = env.gain;
    const peak = velocity;
    const hold = Math.max(seconds, p.attack + 0.01);
    g.cancelScheduledValues(t);
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(peak, t + p.attack);
    g.setTargetAtTime(peak * p.sustain, t + p.attack, p.decay / 3);
    g.setTargetAtTime(0, t + hold, p.release / 3);
    const end = t + hold + p.release * 1.5;
    const hz = midiToHz(midi);
    const count = p.detune !== 0 ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const osc = this.wave
        ? new OscillatorNode(this.ctx, {
            periodicWave: this.wave,
            frequency: hz,
            detune: k === 0 ? 0 : p.detune,
          })
        : new OscillatorNode(this.ctx, {
            type: p.wave as OscillatorType,
            frequency: hz,
            detune: k === 0 ? -p.detune / 2 : p.detune / 2,
          });
      osc.connect(env);
      osc.start(t);
      osc.stop(end);
      live.add(osc, end);
    }
  }
}

class DrumTrack {
  private readonly gains: GainNode[] = [];
  private next = 0;

  constructor(
    private readonly ctx: AudioContext,
    private readonly buffer: AudioBuffer,
    output: AudioNode,
    echo: AudioNode,
    echoSend: number,
    level: number,
  ) {
    const bus = new GainNode(ctx, { gain: level });
    bus.connect(output);
    if (echoSend > 0) bus.connect(new GainNode(ctx, { gain: echoSend })).connect(echo);
    for (let i = 0; i < 4; i++) {
      const g = new GainNode(ctx, { gain: 1 });
      g.connect(bus);
      this.gains.push(g);
    }
  }

  play(t: number, velocity: number, live: LiveSources): void {
    const g = this.gains[this.next];
    this.next = (this.next + 1) % this.gains.length;
    g.gain.setValueAtTime(velocity, t);
    const source = new AudioBufferSourceNode(this.ctx, { buffer: this.buffer });
    source.connect(g);
    source.start(t);
    live.add(source, t + this.buffer.duration);
  }
}

const TRACK_TO_DRUM: Partial<Record<MusicTrack, DrumVoice>> = {
  kick: 'kick',
  snare: 'snare',
  hat: 'hat',
  openHat: 'openHat',
  perc: 'perc',
};

/**
 * One station's band: instruments, drum kit, echo and tone, playing one song at a time with a
 * lookahead scheduler (notes are scheduled up to a short window ahead of the audio clock).
 */
export class StationDeck {
  readonly output: GainNode;
  private readonly instruments: Record<'bass' | 'chord' | 'lead' | 'arp', Instrument>;
  private readonly drums: Record<DrumVoice, DrumTrack>;
  private readonly echoDelay: DelayNode;
  private readonly live = new LiveSources(160);
  private song: Song | null = null;
  private songStart = 0;
  private index = 0;
  /** Notes scheduled since boot (probe). */
  scheduled = 0;

  constructor(
    private readonly ctx: AudioContext,
    readonly sound: StationSound,
    destination: AudioNode,
    kit: Readonly<Record<DrumVoice, AudioBuffer>>,
    waves: Readonly<Record<'epiano' | 'organ' | 'reed', PeriodicWave>>,
    crackleBuffer: AudioBuffer,
  ) {
    // Silent until the station is tuned in (its crackle loop runs all the time).
    this.output = new GainNode(ctx, { gain: 0 });
    const tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: sound.tone, Q: 0.6 });
    const mix = new GainNode(ctx, { gain: 0.8 });
    mix.connect(tone).connect(this.output).connect(destination);
    // Echo: delay with filtered feedback.
    const echoIn = new GainNode(ctx, { gain: 1 });
    this.echoDelay = new DelayNode(ctx, { maxDelayTime: 2, delayTime: 0.375 });
    const feedback = new GainNode(ctx, { gain: sound.echo.feedback });
    const echoTone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: sound.echo.tone, Q: 0.5 });
    echoIn.connect(this.echoDelay).connect(echoTone).connect(feedback).connect(this.echoDelay);
    echoTone.connect(mix);
    this.instruments = {
      bass: new Instrument(ctx, sound.bass, mix, echoIn, waves),
      chord: new Instrument(ctx, sound.chord, mix, echoIn, waves),
      lead: new Instrument(ctx, sound.lead, mix, echoIn, waves),
      arp: new Instrument(ctx, sound.arp, mix, echoIn, waves),
    };
    const drums = {} as Record<DrumVoice, DrumTrack>;
    for (const voice of ['kick', 'snare', 'hat', 'openHat', 'perc'] as const)
      drums[voice] = new DrumTrack(ctx, kit[voice], mix, echoIn, sound.drumEcho[voice], sound.drumLevel);
    this.drums = drums;
    if (sound.crackle > 0) {
      const crackle = new AudioBufferSourceNode(ctx, { buffer: crackleBuffer, loop: true });
      const level = new GainNode(ctx, { gain: sound.crackle * 0.12 });
      crackle.connect(level).connect(this.output);
      crackle.start();
    }
  }

  get currentSong(): Song | null {
    return this.song;
  }

  /** Bar of the current song at context time `now` (−1 when idle). */
  barAt(now: number): number {
    if (!this.song) return -1;
    return Math.floor((now - this.songStart) / (this.song.stepSeconds * 16));
  }

  /** Starts `song` so that its step 0 falls at context time `start` (may be in the past). */
  play(song: Song, start: number): void {
    this.song = song;
    this.songStart = start;
    this.index = 0;
    this.echoDelay.delayTime.setValueAtTime(
      Math.min(2, (60 / song.bpm) * this.sound.echo.beats),
      this.ctx.currentTime,
    );
  }

  /** Brings the deck up (tuned in) at context time `at`. */
  activate(at: number): void {
    this.output.gain.cancelScheduledValues(at);
    this.output.gain.setTargetAtTime(1, at, 0.02);
  }

  /** Stops the song, cuts everything that is still sounding and takes the deck down. */
  stop(at: number): void {
    this.song = null;
    this.live.stopAll(at);
    this.output.gain.cancelScheduledValues(at);
    this.output.gain.setTargetAtTime(0, at, 0.01);
  }

  /** Plays one note now-ish (jingles). */
  note(
    track: 'bass' | 'chord' | 'lead' | 'arp',
    t: number,
    midi: number,
    seconds: number,
    velocity: number,
  ): void {
    this.instruments[track].play(t, midi, seconds, velocity, this.live);
  }

  /** Schedules every note that starts before `until` (skips notes already in the past). */
  schedule(now: number, until: number): void {
    const song = this.song;
    if (!song) return;
    const notes = song.notes;
    const step = song.stepSeconds;
    while (this.index < notes.length) {
      const n = notes[this.index];
      const t = this.songStart + (n.step + (n.step % 2 === 1 ? song.swing : 0)) * step;
      if (t >= until) break;
      this.index++;
      if (t < now - 0.005) continue;
      const drum = TRACK_TO_DRUM[n.track];
      if (drum) this.drums[drum].play(t, n.velocity, this.live);
      else
        this.instruments[n.track as 'bass' | 'chord' | 'lead' | 'arp'].play(
          t,
          n.midi,
          n.length * step * 0.92,
          n.velocity,
          this.live,
        );
      this.scheduled++;
    }
  }

  /** True once every note of the song has been scheduled. */
  get finished(): boolean {
    return this.song === null || this.index >= this.song.notes.length;
  }
}

/** Timbres for the custom oscillator waves (electric piano, organ, reed). */
export function createInstrumentWaves(
  ctx: BaseAudioContext,
): Record<'epiano' | 'organ' | 'reed', PeriodicWave> {
  const make = (amps: number[]): PeriodicWave => {
    const real = new Float32Array(amps.length + 1);
    const imag = new Float32Array(amps.length + 1);
    amps.forEach((a, i) => (imag[i + 1] = a));
    return ctx.createPeriodicWave(real, imag);
  };
  return {
    epiano: make([1, 0.32, 0.06, 0.12, 0.02, 0.04, 0.01]),
    organ: make([1, 0.7, 0.45, 0.05, 0.3, 0.02, 0.02, 0.18]),
    reed: make([1, 0.12, 0.55, 0.08, 0.35, 0.05, 0.22, 0.03, 0.12]),
  };
}
