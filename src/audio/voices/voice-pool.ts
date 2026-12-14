import { AUDIO_BUSES, BUS_INDEX, type AudioBusName } from '../buses';
import { VoiceLimiter } from '../mix/voice-limiter';
import type { Mixer } from '../mix/mixer';
import {
  airAbsorptionCutoff,
  distanceGain,
  occlusionTarget,
  propagationDelay,
  type OcclusionTarget,
} from '../spatial/attenuation';

/** What to play (fill the shared `PLAY` object, then call `VoicePool.play`). */
export interface PlayRequest {
  buffer: AudioBuffer | null;
  bus: AudioBusName;
  /** World position; `spatial = false` plays it at the listener (2D). */
  spatial: boolean;
  x: number;
  y: number;
  z: number;
  gain: number;
  /** Playback rate (pitch). */
  rate: number;
  /** Base importance for the voice limiter (player gun 100 … footstep 20). */
  priority: number;
  /** Audible range (m). */
  maxDistance: number;
  /** Delay the start by the speed of sound over the distance. */
  propagate: boolean;
  /** Extra start delay (s). */
  delay: number;
  /** Reverb send 0..1. */
  wet: number;
  /** 0..1 share of the path blocked by buildings (from the caller's ray test). */
  occlusion: number;
}

/** The request object callers fill (no allocation per sound). */
export const PLAY: PlayRequest = {
  buffer: null,
  bus: 'sfx',
  spatial: true,
  x: 0,
  y: 0,
  z: 0,
  gain: 1,
  rate: 1,
  priority: 50,
  maxDistance: 120,
  propagate: false,
  delay: 0,
  wet: 0.2,
  occlusion: 0,
};

/** Resets `PLAY` to defaults and returns it. */
export function playRequest(buffer: AudioBuffer, bus: AudioBusName): PlayRequest {
  PLAY.buffer = buffer;
  PLAY.bus = bus;
  PLAY.spatial = true;
  PLAY.gain = 1;
  PLAY.rate = 1;
  PLAY.priority = 50;
  PLAY.maxDistance = 120;
  PLAY.propagate = false;
  PLAY.delay = 0;
  PLAY.wet = 0.2;
  PLAY.occlusion = 0;
  return PLAY;
}

class PooledVoice {
  readonly filter: BiquadFilterNode;
  readonly panner: PannerNode;
  readonly dry: GainNode;
  readonly wet: GainNode;
  source: AudioBufferSourceNode | null = null;
  bus: AudioBusName | null = null;
  endTime = 0;
  spatial = true;

  constructor(ctx: BaseAudioContext) {
    this.filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 20000, Q: 0.5 });
    this.panner = new PannerNode(ctx, {
      panningModel: 'equalpower',
      distanceModel: 'linear',
      rolloffFactor: 0,
      refDistance: 1,
      maxDistance: 10000,
    });
    this.dry = new GainNode(ctx, { gain: 0 });
    this.wet = new GainNode(ctx, { gain: 0 });
    this.filter.connect(this.panner);
    this.panner.connect(this.dry);
    this.panner.connect(this.wet);
  }
}

const occluded: OcclusionTarget = { cutoff: 20000, gain: 1 };

/**
 * Positional one-shots: a fixed pool of voice chains (low-pass → panner → dry / reverb send)
 * reused for every sound. Each sound needs a fresh AudioBufferSourceNode (Web Audio sources are
 * single-use); the priority limiter caps how many play at once and steals the least important.
 */
export class VoicePool {
  readonly limiter: VoiceLimiter;
  private readonly voices: PooledVoice[] = [];
  private lx = 0;
  private ly = 0;
  private lz = 0;
  /** Sounds started since boot (for the probe). */
  played = 0;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly mixer: Mixer,
    capacity: number,
    /** Sources nearer than this use HRTF panning; farther ones equal-power. */
    private readonly hrtfDistance: number,
  ) {
    this.limiter = new VoiceLimiter(capacity, AUDIO_BUSES.length);
    for (let i = 0; i < capacity; i++) this.voices.push(new PooledVoice(ctx));
  }

  get capacity(): number {
    return this.voices.length;
  }

  setListener(x: number, y: number, z: number): void {
    this.lx = x;
    this.ly = y;
    this.lz = z;
  }

  /** Plays `request`; returns the voice slot or −1 if it was dropped (or out of range). */
  play(request: PlayRequest): number {
    const buffer = request.buffer;
    if (!buffer) return -1;
    const now = this.ctx.currentTime;
    let distance = 0;
    if (request.spatial) {
      const dx = request.x - this.lx;
      const dy = request.y - this.ly;
      const dz = request.z - this.lz;
      distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (distance >= request.maxDistance) return -1;
    }
    occlusionTarget(request.occlusion, occluded);
    const level =
      request.gain * (request.spatial ? distanceGain(distance, request.maxDistance) : 1) * occluded.gain;
    if (level < 0.002) return -1;
    const slot = this.limiter.acquire(request.priority, Math.min(1, level), now, BUS_INDEX[request.bus]);
    if (slot < 0) return -1;
    const v = this.voices[slot];
    let start = now + request.delay + (request.propagate && request.spatial ? propagationDelay(distance) : 0);
    if (this.limiter.lastStolen && v.source) {
      // Fade the stolen voice out quickly, then start the new one on the same chain.
      v.dry.gain.cancelScheduledValues(now);
      v.dry.gain.setValueAtTime(v.dry.gain.value, now);
      v.dry.gain.linearRampToValueAtTime(0, now + 0.008);
      v.wet.gain.cancelScheduledValues(now);
      v.wet.gain.setValueAtTime(v.wet.gain.value, now);
      v.wet.gain.linearRampToValueAtTime(0, now + 0.008);
      v.source.stop(now + 0.01);
      start = Math.max(start, now + 0.012);
    } else {
      v.dry.gain.cancelScheduledValues(now);
      v.wet.gain.cancelScheduledValues(now);
    }
    if (v.bus !== request.bus) {
      if (v.bus !== null) {
        v.dry.disconnect();
        v.wet.disconnect();
      }
      v.dry.connect(this.mixer.input[request.bus]);
      v.wet.connect(this.mixer.send[request.bus]);
      v.bus = request.bus;
    }
    v.dry.gain.setValueAtTime(level, start);
    v.wet.gain.setValueAtTime(level * request.wet, start);
    v.filter.frequency.setValueAtTime(
      Math.min(request.spatial ? airAbsorptionCutoff(distance) : 20000, occluded.cutoff),
      start,
    );
    v.spatial = request.spatial;
    const near = request.spatial && distance < this.hrtfDistance;
    const model: PanningModelType = near ? 'HRTF' : 'equalpower';
    if (v.panner.panningModel !== model) v.panner.panningModel = model;
    const px = request.spatial ? request.x : this.lx;
    const py = request.spatial ? request.y : this.ly;
    const pz = request.spatial ? request.z : this.lz;
    v.panner.positionX.setValueAtTime(px, now);
    v.panner.positionY.setValueAtTime(py, now);
    v.panner.positionZ.setValueAtTime(pz, now);
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: request.rate });
    source.connect(v.filter);
    source.start(start);
    v.source = source;
    v.endTime = start + buffer.duration / Math.max(0.05, request.rate) + 0.05;
    this.played++;
    return slot;
  }

  /** Per frame: frees finished voices and keeps 2D voices at the listener. */
  update(): void {
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.source) continue;
      if (now >= v.endTime) {
        v.source.disconnect();
        v.source = null;
        this.limiter.release(i);
      } else if (!v.spatial) {
        v.panner.positionX.value = this.lx;
        v.panner.positionY.value = this.ly;
        v.panner.positionZ.value = this.lz;
      }
    }
  }

  /** Stops everything at once (scene reset). */
  stopAll(): void {
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.source) continue;
      v.source.stop(now);
      v.source.disconnect();
      v.source = null;
      this.limiter.release(i);
    }
  }
}
