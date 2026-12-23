import type { AudioEngine } from '../../audio/audio-engine';
import {
  FOOTSTEP_GAITS,
  FOOTSTEP_SURFACES,
  FOOTSTEP_VARIANTS_PER_SOLE,
  type FootstepGait,
  type FootstepSole,
  type FootstepSurface,
} from '../../audio/synth/foley-sounds';
import { playRequest } from '../../audio/voices/voice-pool';
import type { Animator, AnimState } from '../../characters/anim/animator';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import type { PlayerCharacter } from '../../characters/player/player-character';
import type { PlayerPresentation } from '../../characters/player/player-systems';
import { Rng } from '../../core/rng';
import { GroundSurface } from '../../world/gen/types';

/** Footstep sound for a ground surface code (GroundSurface); rain turns paving `wet`. */
export function footstepSurface(surface: number, wet: boolean): FootstepSurface {
  switch (surface) {
    case GroundSurface.grass:
      return 'grass';
    case GroundSurface.gravel:
      return 'gravel';
    case GroundSurface.steel:
      return 'metal';
    default:
      return wet ? 'wet' : 'hard';
  }
}

/** Left foot (0) or right foot (1). */
export type Foot = 0 | 1;

/**
 * Which foot the gait cycle put down between two phases (the clips put the left foot down at
 * phase 0 and the right at 0.5), or −1. The interval is half-open (prev, next]; if a long frame
 * skipped past both contacts, the later one counts.
 */
export function footDown(prev: number, next: number): Foot | -1 {
  let moved = next - prev;
  if (moved < 0) moved += 1;
  if (moved <= 0) return -1;
  let left = -prev;
  if (left <= 0) left += 1;
  let right = 0.5 - prev;
  if (right <= 0) right += 1;
  const l = left <= moved;
  const r = right <= moved;
  if (l && r) return left > right ? 0 : 1;
  return l ? 0 : r ? 1 : -1;
}

/** One played step (the sink turns it into a sound). */
export interface StepSound {
  /** `swim` = a swimming stroke. */
  surface: FootstepSurface | 'swim';
  gait: FootstepGait;
  foot: Foot;
  /** Index into the set: soft soles first, then hard soles. */
  variant: number;
  x: number;
  y: number;
  z: number;
  gain: number;
  rate: number;
  priority: number;
}

/** Where steps go: the audio engine in the game, a recorder in tests. Returns false if dropped. */
export type StepSink = (step: StepSound) => boolean;

/** Levels and speeds (content/audio AUDIO_TUNING). */
export interface FootstepTuning {
  readonly footstepRange: number;
  readonly footstepNpcs: number;
  readonly footstepGain: {
    readonly walk: number;
    readonly run: number;
    readonly sprint: number;
    readonly crouch: number;
    readonly swim: number;
    readonly npc: number;
  };
  readonly footstepSpeeds: { readonly min: number; readonly run: number; readonly sprint: number };
  readonly hardSoles: number;
}

interface Walker {
  /** Gait phase and the animation state it came from at the last frame this walker was seen. */
  phase: number;
  state: AnimState;
  frame: number;
  sole: FootstepSole;
  /** This person's pitch (build, shoe size). */
  pitch: number;
  /** Last variant within the sole's range (never repeated twice in a row). */
  last: number;
}

/** Bank names per surface and gait, built once (no strings per step). */
const STEP_NAMES = Object.fromEntries(
  FOOTSTEP_SURFACES.map((s) => [s, Object.fromEntries(FOOTSTEP_GAITS.map((g) => [g, `step:${s}:${g}`]))]),
) as Readonly<Record<FootstepSurface, Readonly<Record<FootstepGait, string>>>>;

/** Plays steps through the audio engine's voice pool. */
export function audioStepSink(audio: AudioEngine): StepSink {
  return (step) => {
    const name = step.surface === 'swim' ? 'swim' : STEP_NAMES[step.surface][step.gait];
    const req = playRequest(audio.bank.get(name, step.variant), 'sfx');
    req.x = step.x;
    req.y = step.y;
    req.z = step.z;
    req.gain = step.gain;
    req.rate = step.rate;
    req.priority = step.priority;
    req.maxDistance = 30;
    req.wet = 0.15;
    return audio.play(req) >= 0;
  };
}

const PLAYER_ID = -1;

/**
 * Footsteps from the animation: a step plays on the frame the walk/run/crouch cycle puts a foot
 * down (strokes while swimming), so sound and feet stay together at any speed, through blends
 * and the slower updates of distant NPCs. Each step picks the surface underfoot, the walking or
 * running set, the person's shoes, a variant other than the last one, and a little pitch and
 * level spread (the right foot slightly different from the left).
 */
export class Footsteps {
  /** Steps played since boot (probe). */
  steps = 0;
  /** Gait cycles the player's animation has run while moving (probe: two steps per cycle). */
  playerCycles = 0;
  /** The last step (probe). */
  readonly last: StepSound = {
    surface: 'hard',
    gait: 'walk',
    foot: 0,
    variant: 0,
    x: 0,
    y: 0,
    z: 0,
    gain: 0,
    rate: 1,
    priority: 0,
  };
  private readonly walkers = new Map<number, Walker>();
  /** The nearest people walking, nearest first, and how far away they are (squared). */
  private readonly near: NpcCharacter[] = [];
  private readonly nearD2: number[] = [];
  private readonly rng = new Rng(0x5eed);
  private frame = 0;

  constructor(
    private readonly sink: StepSink,
    private readonly surfaceAt: (x: number, y: number, z: number) => number,
    private readonly wet: () => boolean,
    private readonly tuning: FootstepTuning,
  ) {}

  forget(npc: NpcCharacter): void {
    this.walkers.delete(npc.entity);
  }

  /** Once per rendered frame, after the animation. */
  update(
    player: PlayerCharacter | null,
    presentation: PlayerPresentation | null,
    npcs: readonly NpcCharacter[],
    lx: number,
    lz: number,
  ): void {
    this.frame++;
    if (
      player &&
      presentation &&
      !player.seated &&
      !player.dead &&
      !player.ragdoll &&
      presentation.seat === null
    ) {
      const p = presentation.interpolated;
      this.feet(PLAYER_ID, presentation.animator, player.motor.speed, p.x, p.y, p.z, false);
    }
    this.findNear(npcs, lx, lz);
    for (const npc of this.near) {
      const p = npc.interpolated;
      this.feet(npc.entity, npc.animator, npc.motor.speed, p.x, p.y, p.z, true);
    }
  }

  /** The nearest people on the move within earshot (those who stand still make no steps). */
  private findNear(npcs: readonly NpcCharacter[], lx: number, lz: number): void {
    const { near, nearD2 } = this;
    const { footstepNpcs, footstepRange, footstepSpeeds } = this.tuning;
    near.length = 0;
    nearD2.length = 0;
    for (const npc of npcs) {
      if (npc.seat || npc.knockedDown || npc.motor.speed < footstepSpeeds.min) continue;
      const p = npc.interpolated;
      const d2 = (p.x - lx) ** 2 + (p.z - lz) ** 2;
      if (d2 > footstepRange * footstepRange) continue;
      let i = near.length;
      if (i === footstepNpcs) {
        if (d2 >= nearD2[i - 1]) continue;
        i--;
      }
      for (; i > 0 && nearD2[i - 1] > d2; i--) {
        near[i] = near[i - 1];
        nearD2[i] = nearD2[i - 1];
      }
      near[i] = npc;
      nearD2[i] = d2;
    }
  }

  /**
   * One character's feet this frame (`id`: an NPC entity, −1 the player). A walker unseen last
   * frame, or whose animation state changed, only resynchronises.
   */
  feet(id: number, animator: Animator, speed: number, x: number, y: number, z: number, npc: boolean): void {
    const state = animator.state;
    const phase = animator.gaitPhase;
    let w = this.walkers.get(id);
    if (!w) {
      const hash = Math.imul((id + 2) | 0, 0x9e3779b1) >>> 0;
      w = {
        phase,
        state,
        frame: this.frame,
        sole: npc && (hash & 0xffff) / 0x10000 < this.tuning.hardSoles ? 'hard' : 'soft',
        pitch: npc ? 0.93 + 0.14 * ((hash >>> 16) / 0x10000) : 1,
        last: -1,
      };
      this.walkers.set(id, w);
      return;
    }
    const continuous = w.frame === this.frame - 1 && w.state === state;
    const prev = w.phase;
    w.phase = phase;
    w.state = state;
    w.frame = this.frame;
    if (!continuous || phase < 0) return;
    const moving = speed >= this.tuning.footstepSpeeds.min;
    if (id === PLAYER_ID && moving) this.playerCycles += phase >= prev ? phase - prev : phase - prev + 1;
    const foot = footDown(prev, phase);
    if (foot === -1 || !moving) return;
    this.play(w, state, foot, speed, x, y, z, npc);
  }

  private play(
    w: Walker,
    state: AnimState,
    foot: Foot,
    speed: number,
    x: number,
    y: number,
    z: number,
    npc: boolean,
  ): void {
    const g = this.tuning.footstepGain;
    const speeds = this.tuning.footstepSpeeds;
    const rng = this.rng;
    const swim = state === 'swim';
    const gait: FootstepGait = !swim && state !== 'crouch' && speed >= speeds.run ? 'run' : 'walk';
    let gain: number;
    if (swim) gain = g.swim * Math.min(1, 0.4 + speed / 2.5);
    else if (state === 'crouch') gain = g.crouch;
    else if (gait === 'run') gain = speed >= speeds.sprint ? g.sprint : g.run;
    // A slow shuffle is quieter than a stride.
    else gain = g.walk * Math.min(1, 0.5 + speed / 3.2);
    const n = FOOTSTEP_VARIANTS_PER_SOLE;
    let pick: number;
    if (w.last < 0) pick = rng.int(0, n);
    else {
      pick = rng.int(0, n - 1);
      if (pick >= w.last) pick++;
    }
    w.last = pick;
    const step = this.last;
    step.surface = swim ? 'swim' : footstepSurface(this.surfaceAt(x, y, z), this.wet());
    step.gait = gait;
    step.foot = foot;
    step.variant = swim ? pick : (w.sole === 'hard' ? n : 0) + pick;
    step.x = x;
    step.y = y;
    step.z = z;
    step.gain = gain * (npc ? g.npc : 1) * rng.range(0.88, 1.1) * (foot === 1 ? 0.94 : 1);
    step.rate = w.pitch * rng.range(0.96, 1.04) * (foot === 1 ? 0.985 : 1);
    step.priority = npc ? 18 : 25;
    if (this.sink(step)) this.steps++;
  }
}
