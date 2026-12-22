import type { Mixer } from '../mix/mixer';
import { babbleLine, type VoiceProfile } from '../voice/babble';
import { BabbleVoice } from '../voice/babble-voice';
import type { DrumKitKind, DrumVoice } from './drum-kits';
import { partsSeconds, type RadioSpeech, type SongName, type SpeechPart } from './radio-speech';
import { generateSong } from './song-generator';
import { StationDeck, type StationSound } from './station-deck';
import {
  AD_JINGLE_SECONDS,
  AD_LINE_GAP,
  createSegment,
  describeSlot,
  fillTemplate,
  segmentAt,
  speechSeconds,
  type ScheduledSegment,
  type SegmentKind,
  type StationProgram,
} from './station-schedule';
import { degreeToMidi, keyName, SCALES } from './theory';

export interface RadioAd {
  readonly product: string;
  readonly lines: readonly string[];
}

/** Everything a station needs (built by the game from content). */
export interface RadioStationSetup {
  readonly id: string;
  /** On-air name, e.g. "NEON 88.3". */
  readonly name: string;
  readonly program: StationProgram;
  readonly sound: StationSound;
  readonly djName: string;
  readonly djVoice: VoiceProfile;
  /** DJ links: templates with {next}, {prev}, {station}, {dj}. */
  readonly djLines: readonly string[];
  readonly ads: readonly RadioAd[];
  readonly announcer: VoiceProfile;
  /** Station ident read over the jingle (template). */
  readonly ident: string;
  songName(seed: number): { readonly title: string; readonly artist: string };
}

export interface RadioSubtitle {
  station: string;
  speaker: string;
  text: string;
  seconds: number;
}

interface PendingLine {
  at: number;
  speaker: string;
  text: string;
  seconds: number;
}

const PENDING = 8;

/**
 * The car radio: three generated stations whose programmes run on the game clock. Tuning in
 * finds the segment at the current clock time and joins it mid-way (a burst of static covers the
 * switch). Songs and jingles play on the station's deck into the music bus; DJ links, idents
 * and ads are rendered speech clips (`RadioSpeech`; a DJ link is its text clips with the song
 * title and artist clips between them) through a "microphone" band-pass with subtitles, into the
 * radio bus (so the player can set the music and the talk apart). Tuning in mid-line plays the
 * rest of the line. A line without clips falls back to the babble voice.
 */
export class Radio {
  station = -1;
  on = false;
  onSubtitle: ((line: RadioSubtitle) => void) | null = null;
  onNowPlaying: ((station: string, title: string, artist: string) => void) | null = null;
  readonly nowPlaying = { title: '', artist: '' };
  /** DJ / ad lines spoken since boot (probe). */
  linesSpoken = 0;
  private readonly decks: (StationDeck | null)[];
  /** Talk (DJ, ads, static) and music each pass an on/off gate and a ducker. */
  private readonly output: GainNode;
  private readonly ducker: GainNode;
  private readonly musicOutput: GainNode;
  private readonly musicDucker: GainNode;
  private duckMusic = 1;
  private duckTalk = 1;
  private readonly voiceBus: GainNode;
  private readonly dj: BabbleVoice;
  private readonly announcer: BabbleVoice;
  /** Speech clips scheduled for the current talk segment; the serial cancels pending decodes. */
  private readonly talkSources: AudioBufferSourceNode[] = [];
  private talkSerial = 0;
  private talkEnd = 0;
  /** Talk lines spoken with rendered clips / with the babble fallback (probe). */
  voicedLines = 0;
  babbleLines = 0;
  private readonly segment: ScheduledSegment = createSegment();
  private readonly scratch: ScheduledSegment = createSegment();
  private segStart = 0;
  private segEnd = 0;
  private readonly pending: PendingLine[] = Array.from({ length: PENDING }, () => ({
    at: 0,
    speaker: '',
    text: '',
    seconds: 0,
  }));
  private pendingCount = 0;

  constructor(
    private readonly ctx: AudioContext,
    mixer: Mixer,
    readonly stations: readonly RadioStationSetup[],
    private readonly buffers: { staticNoise: AudioBuffer; crackle: AudioBuffer; noise: AudioBuffer },
    private readonly kit: (kind: DrumKitKind) => Readonly<Record<DrumVoice, AudioBuffer>>,
    private readonly waves: Readonly<Record<'epiano' | 'organ' | 'reed', PeriodicWave>>,
    glottal: PeriodicWave,
    private readonly speech: RadioSpeech | null = null,
  ) {
    this.output = new GainNode(ctx, { gain: 0 });
    this.ducker = new GainNode(ctx, { gain: 1 });
    this.output.connect(this.ducker).connect(mixer.input.radio);
    this.musicOutput = new GainNode(ctx, { gain: 0 });
    this.musicDucker = new GainNode(ctx, { gain: 1 });
    this.musicOutput.connect(this.musicDucker).connect(mixer.input.music);
    // Voices through a broadcast microphone band.
    this.voiceBus = new GainNode(ctx, { gain: 0.9 });
    const low = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 180, Q: 0.7 });
    const presence = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2500, Q: 1, gain: 5 });
    this.voiceBus.connect(low).connect(presence).connect(this.output);
    this.dj = new BabbleVoice(ctx, this.voiceBus, buffers.noise, glottal, 0.15);
    this.announcer = new BabbleVoice(ctx, this.voiceBus, buffers.noise, glottal, 0.1);
    this.decks = stations.map(() => null);
  }

  start(): void {
    this.dj.start();
    this.announcer.start();
  }

  get stationName(): string {
    return this.stations[this.station]?.name ?? 'OFF';
  }

  get segmentKind(): SegmentKind | 'off' {
    return this.on && this.station >= 0 ? this.segment.kind : 'off';
  }

  get speaking(): boolean {
    return this.dj.speaking || this.announcer.speaking || this.ctx.currentTime < this.talkEnd;
  }

  /** Probe view of the song on air. */
  songInfo(): { title: string; artist: string; key: string; bpm: number; bar: number; bars: number } | null {
    const deck = this.decks[this.station];
    const song = deck?.currentSong;
    if (!this.on || !deck || !song || this.segment.kind !== 'song') return null;
    return {
      title: this.nowPlaying.title,
      artist: this.nowPlaying.artist,
      key: keyName(song.root, song.scale),
      bpm: song.bpm,
      bar: deck.barAt(this.ctx.currentTime),
      bars: song.bars,
    };
  }

  scheduledNotes(): number {
    let n = 0;
    for (const deck of this.decks) n += deck?.scheduled ?? 0;
    return n;
  }

  /**
   * Lowers the music and the talk under story dialogue (1 = full level): quickly down, slowly
   * back up.
   */
  duck(music: number, talk: number): void {
    const t = this.ctx.currentTime;
    if (Math.abs(music - this.duckMusic) >= 0.01) {
      this.musicDucker.gain.setTargetAtTime(music, t, music < this.duckMusic ? 0.04 : 0.3);
      this.duckMusic = music;
    }
    if (Math.abs(talk - this.duckTalk) >= 0.01) {
      this.ducker.gain.setTargetAtTime(talk, t, talk < this.duckTalk ? 0.04 : 0.3);
      this.duckTalk = talk;
    }
  }

  /** Radio on (in a vehicle) or off; turning on rejoins the programme at `clock`. */
  setOn(on: boolean, clock: number): void {
    if (on === this.on) return;
    this.on = on;
    const t = this.ctx.currentTime;
    if (on) this.fetchTalk(this.station);
    if (on && this.station >= 0) this.join(clock, true);
    else this.silence(t);
    this.output.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.15 : 0.25);
    this.musicOutput.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.15 : 0.25);
  }

  /** Tunes to station `index` (−1: off) at game-clock time `clock`. */
  tune(index: number, clock: number): void {
    const next = index >= 0 && index < this.stations.length ? index : -1;
    if (next === this.station) return;
    this.silence(this.ctx.currentTime);
    this.station = next;
    if (this.on) this.fetchTalk(next);
    if (this.on && next >= 0) this.join(clock, true);
  }

  /** Starts fetching a station's speech packs (once each). */
  private fetchTalk(station: number): void {
    const speech = this.speech;
    if (!speech || station < 0) return;
    for (const pack of speech.packs(station)) speech.library.fetchPack(pack).catch(() => undefined);
  }

  /** The next station in the dial order, with "off" after the last. */
  nextStation(step = 1): number {
    const count = this.stations.length + 1;
    return ((((this.station + 1 + step) % count) + count) % count) - 1;
  }

  /** Per frame: segment changes, note scheduling (lookahead), pending subtitles. */
  update(frameSeconds: number): void {
    if (!this.on || this.station < 0) return;
    const now = this.ctx.currentTime;
    const lookahead = Math.min(1, Math.max(0.25, frameSeconds * 2.5));
    if (now + lookahead >= this.segEnd) {
      // Seamless: the next segment starts exactly where this one ends.
      const s = this.segment;
      describeSlot(this.stations[this.station].program, s.slot + 1, s.startSeconds + s.durationSeconds, s);
      this.segStart = this.segEnd;
      this.enter(0);
    }
    this.decks[this.station]?.schedule(now, now + lookahead);
    for (let i = 0; i < this.pendingCount; i++) {
      const line = this.pending[i];
      if (line.at > now) continue;
      this.onSubtitle?.({
        station: this.stationName,
        speaker: line.speaker,
        text: line.text,
        seconds: line.seconds,
      });
      // Remove by swapping with the last pending line.
      const last = this.pending[this.pendingCount - 1];
      this.pending[i] = last;
      this.pending[this.pendingCount - 1] = line;
      this.pendingCount--;
      i--;
    }
  }

  private silence(at: number): void {
    const deck = this.decks[this.station];
    deck?.stop(at + 0.03);
    this.dj.stop(at);
    this.announcer.stop(at);
    this.talkSerial++;
    for (const source of this.talkSources) {
      try {
        source.stop(at);
      } catch {
        // Already stopped.
      }
    }
    this.talkSources.length = 0;
    this.talkEnd = Math.min(this.talkEnd, at);
    this.pendingCount = 0;
  }

  private deck(index: number): StationDeck {
    let deck = this.decks[index];
    if (!deck) {
      const setup = this.stations[index];
      deck = new StationDeck(
        this.ctx,
        setup.sound,
        this.musicOutput,
        this.kit(setup.sound.kit),
        this.waves,
        this.buffers.crackle,
      );
      this.decks[index] = deck;
    }
    return deck;
  }

  private join(clock: number, withStatic: boolean): void {
    const setup = this.stations[this.station];
    const now = this.ctx.currentTime;
    const gap = withStatic ? 0.3 : 0.05;
    if (withStatic) {
      const burst = new AudioBufferSourceNode(this.ctx, { buffer: this.buffers.staticNoise });
      const level = new GainNode(this.ctx, { gain: 0.18 });
      burst.connect(level).connect(this.output);
      burst.start(now, 0, 0.32);
    }
    this.deck(this.station).activate(now + gap * 0.5);
    segmentAt(setup.program, clock, this.segment);
    const offset = clock + setup.program.offsetSeconds - this.segment.startSeconds;
    this.segStart = now + gap - offset;
    this.enter(offset);
  }

  /** The next song in the rotation after the current segment (null: none in a full turn). */
  private nextSong(): SongName | null {
    const program = this.stations[this.station].program;
    const s = this.scratch;
    let start = this.segment.startSeconds + this.segment.durationSeconds;
    for (let slot = this.segment.slot + 1; slot < this.segment.slot + 1 + program.rotation.length; slot++) {
      describeSlot(program, slot, start, s);
      if (s.kind === 'song') return this.stations[this.station].songName(s.seed);
      start += s.durationSeconds;
    }
    return null;
  }

  /** Starts the current segment `offset` seconds in. */
  private enter(offset: number): void {
    const setup = this.stations[this.station];
    const s = this.segment;
    const deck = this.deck(this.station);
    this.segEnd = this.segStart + s.durationSeconds;
    const now = this.ctx.currentTime;
    switch (s.kind) {
      case 'song': {
        const song = generateSong(setup.program.style, s.seed);
        deck.play(song, this.segStart);
        const name = setup.songName(s.seed);
        this.nowPlaying.title = name.title;
        this.nowPlaying.artist = name.artist;
        this.onNowPlaying?.(setup.name, name.title, name.artist);
        break;
      }
      case 'dj': {
        const template = setup.djLines[s.item] ?? '';
        const next = this.nextSong();
        const prev = this.nowPlaying.title
          ? { title: this.nowPlaying.title, artist: this.nowPlaying.artist }
          : null;
        const text = fillTemplate(template, {
          next: next ? `"${next.title}" by ${next.artist}` : 'more music',
          prev: prev ? `"${prev.title}" by ${prev.artist}` : 'that one',
          station: setup.name,
          dj: setup.djName,
        });
        const parts = this.speech?.djLink(this.station, s.item, next, prev) ?? null;
        if (parts) {
          this.talk(parts, setup.djName, text, this.segStart + 0.3);
          break;
        }
        const at = Math.max(now + 0.05, this.segStart + 0.3);
        if (this.segEnd - at > 1) this.say(this.dj, setup.djName, text, at, this.segEnd - at - 0.2);
        break;
      }
      case 'ad': {
        const ad = setup.ads[s.item];
        if (!ad) break;
        if (offset < AD_JINGLE_SECONDS) this.jingle(Math.max(now + 0.05, this.segStart), setup);
        let at = AD_JINGLE_SECONDS;
        for (let i = 0; i < ad.lines.length; i++) {
          const line = ad.lines[i];
          const parts = this.speech?.adLine(this.station, s.item, i) ?? null;
          if (parts && this.speech) {
            const seconds = partsSeconds(parts, this.speech.library);
            this.talk(parts, ad.product, line, this.segStart + at);
            at += seconds + AD_LINE_GAP;
            continue;
          }
          const seconds = speechSeconds(line);
          const lineAt = Math.max(now + 0.05, this.segStart + at);
          if (at + seconds > offset && this.segEnd - lineAt > 0.6)
            this.say(this.announcer, ad.product, line, lineAt, Math.min(seconds, this.segEnd - lineAt - 0.1));
          at += seconds + AD_LINE_GAP;
        }
        break;
      }
      case 'ident': {
        if (offset < s.durationSeconds - 1) {
          const at = Math.max(now + 0.05, this.segStart);
          this.jingle(at, setup);
          const text = fillTemplate(setup.ident, { station: setup.name, dj: setup.djName });
          const parts = this.speech?.ident(this.station) ?? null;
          if (parts) this.talk(parts, setup.djName, text, this.segStart + 0.6);
          else this.say(this.dj, setup.djName, text, at + 0.6, s.durationSeconds - 0.8);
        }
        break;
      }
    }
  }

  /** The babble fallback for a line without rendered clips. */
  private say(voice: BabbleVoice, speaker: string, text: string, at: number, seconds: number): void {
    voice.speak(
      babbleLine(
        text,
        voice === this.dj ? this.stations[this.station].djVoice : this.stations[this.station].announcer,
        seconds,
      ),
      speaker,
      at,
    );
    this.linesSpoken++;
    this.babbleLines++;
    this.subtitle(speaker, text, at, seconds);
  }

  /**
   * Speaks rendered clips in order from context time `at`, with a subtitle. A line that started
   * before now (tuned in late) plays from where the programme is; clips still being decoded are
   * scheduled when they are ready (a station switch in between cancels them).
   */
  private talk(parts: readonly SpeechPart[], speaker: string, text: string, at: number): void {
    const speech = this.speech;
    if (!speech) return;
    const now = this.ctx.currentTime;
    const seconds = partsSeconds(parts, speech.library);
    if (at + seconds <= now + 0.1) return;
    this.linesSpoken++;
    this.voicedLines++;
    this.talkEnd = Math.max(this.talkEnd, at + seconds);
    const shown = Math.max(at, now);
    this.subtitle(speaker, text, shown, at + seconds - shown);
    const ready = parts.map((p) => speech.library.ready(p.key));
    if (ready.every((b) => b !== null)) {
      this.scheduleTalk(parts, ready, at);
      return;
    }
    const serial = this.talkSerial;
    void Promise.all(parts.map((p) => speech.library.load(p.key))).then((loaded) => {
      if (serial !== this.talkSerial || !loaded.every((b) => b !== null)) return;
      this.scheduleTalk(parts, loaded, at);
    });
  }

  private scheduleTalk(parts: readonly SpeechPart[], buffers: readonly AudioBuffer[], at: number): void {
    const earliest = this.ctx.currentTime + 0.02;
    let t = at;
    for (let i = 0; i < parts.length; i++) {
      t += parts[i].gap;
      const buffer = buffers[i];
      const end = t + buffer.duration;
      if (end > earliest) {
        const source = new AudioBufferSourceNode(this.ctx, { buffer });
        source.connect(this.voiceBus);
        source.start(Math.max(t, earliest), Math.max(0, earliest - t));
        source.onended = () => {
          const k = this.talkSources.indexOf(source);
          if (k >= 0) this.talkSources.splice(k, 1);
          source.disconnect();
        };
        this.talkSources.push(source);
      }
      t = end;
    }
  }

  private subtitle(speaker: string, text: string, at: number, seconds: number): void {
    if (this.pendingCount >= PENDING) return;
    const p = this.pending[this.pendingCount++];
    p.at = at;
    p.speaker = speaker;
    p.text = text;
    p.seconds = seconds;
  }

  /** A short station sting: an arpeggio of the home chord on the lead and a chord stab. */
  private jingle(at: number, setup: RadioStationSetup): void {
    const style = setup.program.style;
    const scale = SCALES[style.scales[0]];
    const root = style.roots[0] + 24;
    const deck = this.deck(this.station);
    [0, 2, 4, 7].forEach((degree, i) =>
      deck.note('lead', at + i * 0.14, degreeToMidi(root, scale, degree), 0.22, 0.7),
    );
    for (const degree of [0, 2, 4])
      deck.note('chord', at + 0.56, degreeToMidi(root - 12, scale, degree), 0.9, 0.5);
  }
}
