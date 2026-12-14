import { clamp, clamp01, smoothstep } from '../../core/math';
import { BONE_INDEX, UPPER_BODY_BONES } from '../rig/skeleton-def';
import { Blend1D } from './blend-1d';
import type { Clip, ClipLibrary } from './clip';
import { addPose, blendPoses, boneMask, Pose } from './pose';

export type AnimState = 'locomotion' | 'crouch' | 'air' | 'climb' | 'swim' | 'dead' | 'seated';
/** Upper-body aim pose per kind of weapon. */
export type AimStyle = 'unarmed' | 'melee' | 'pistol' | 'rifle' | 'throw';
/** How the arms carry a weapon while not aiming. */
export type CarryStyle = 'none' | 'melee' | 'pistol' | 'rifle';
/** One-shot upper-body moves (strikes, throws, reloads, pump/bolt cycles). */
export type ActionClip =
  'punch' | 'jab' | 'hook' | 'batSwing' | 'batOverhead' | 'throw' | 'reloadPistol' | 'reloadRifle' | 'pump';

/** What the animation needs to know about the character each frame. */
export interface AnimatorInput {
  mode: 'ground' | 'air' | 'swim' | 'climb' | 'dead';
  /** Horizontal speed, m/s. */
  speed: number;
  crouched: boolean;
  verticalSpeed: number;
  /** 0..1 while climbing. */
  climbProgress: number;
  aiming: boolean;
  /** Aim pitch in radians (+ = up). */
  aimPitch: number;
  /** Head look yaw relative to the body, radians (+ = left). */
  lookYaw: number;
  /** Seated in a vehicle: the clip to hold (overrides the motor mode), and steering −1..1. */
  seatedClip: 'sitDrive' | 'sitRide' | 'sitPassenger' | null;
  steer: number;
  /** Which aim pose the upper body takes while aiming, and how the arms carry the weapon otherwise. */
  aimStyle: AimStyle;
  carry: CarryStyle;
  /** Surrendering: hands raised (overrides the upper body). */
  handsUp: boolean;
}

export const REQUIRED_CLIPS = [
  'idle',
  'walk',
  'run',
  'sprint',
  'crouchIdle',
  'crouchWalk',
  'jump',
  'fall',
  'land',
  'climb',
  'swimIdle',
  'swim',
  'aim',
  'punch',
  'hit',
  'die',
  'sitDrive',
  'sitRide',
  'sitPassenger',
  'aimMelee',
  'aimPistol',
  'aimRifle',
  'aimThrow',
  'carryMelee',
  'carryPistol',
  'carryRifle',
  'jab',
  'hook',
  'batSwing',
  'batOverhead',
  'throw',
  'reloadPistol',
  'reloadRifle',
  'pump',
  'recoil',
  'handsUp',
] as const;

type ClipName = (typeof REQUIRED_CLIPS)[number];

const AIM_CLIP: Record<AimStyle, ClipName> = {
  unarmed: 'aim',
  melee: 'aimMelee',
  pistol: 'aimPistol',
  rifle: 'aimRifle',
  throw: 'aimThrow',
};

/** Crossfade time into each state (seconds). */
const FADE_IN: Record<AnimState, number> = {
  locomotion: 0.2,
  crouch: 0.25,
  air: 0.15,
  climb: 0.1,
  swim: 0.35,
  dead: 0.12,
  seated: 0.25,
};

const UPPER_MASK = boneMask(UPPER_BODY_BONES);
const ARMS_MASK = boneMask(['upperArmL', 'lowerArmL', 'handL', 'upperArmR', 'lowerArmR', 'handR']);
const RIGHT_ARM_MASK = boneMask(['upperArmR', 'lowerArmR', 'handR']);
const RAD2DEG = 180 / Math.PI;

export function emptyAnimatorInput(): AnimatorInput {
  return {
    mode: 'ground',
    speed: 0,
    crouched: false,
    verticalSpeed: 0,
    climbProgress: 0,
    aiming: false,
    aimPitch: 0,
    lookYaw: 0,
    seatedClip: null,
    steer: 0,
    aimStyle: 'unarmed',
    carry: 'none',
    handsUp: false,
  };
}

/**
 * Character animation state machine:
 * base state (speed-blended locomotion / crouch / air / climb / swim / death) with crossfades →
 * landing overlay → weapon carry (arms) → upper-body aim per weapon style → one-shot moves
 * (strikes, throws, reloads) → hands up → additive hit flinch and gun recoil → procedural aim
 * pitch and head look. Allocation-free per update.
 */
export class Animator {
  state: AnimState = 'locomotion';
  /** Seconds in the current state. */
  stateTime = 0;
  private readonly clips: Record<ClipName, Clip>;
  private readonly loco: Blend1D;
  private readonly crouch: Blend1D;
  private readonly swim: Blend1D;
  private readonly statePose = new Pose();
  private readonly from = new Pose();
  private readonly tmp = new Pose();
  private readonly tmp2 = new Pose();
  private readonly last = new Pose();
  private fade = 1;
  private fadeDuration = 0.2;
  private landTime = Infinity;
  private landStrength = 0;
  private action: Clip | null = null;
  private actionTime = Infinity;
  private actionSpeed = 1;
  private hitTime = Infinity;
  private hitStrength = 0;
  private recoilTime = Infinity;
  private recoilStrength = 0;
  private aimWeight = 0;
  private carryWeight = 0;
  private carryStyle: CarryStyle = 'none';
  private handsUpWeight = 0;

  constructor(library: ClipLibrary) {
    const clips = {} as Record<ClipName, Clip>;
    for (const name of REQUIRED_CLIPS) {
      const clip = library[name];
      if (!clip) throw new Error(`Animator: missing clip "${name}"`);
      clips[name] = clip;
    }
    this.clips = clips;
    this.loco = new Blend1D([
      { clip: clips.idle, at: 0 },
      { clip: clips.walk, at: 1.6 },
      { clip: clips.run, at: 4.6 },
      { clip: clips.sprint, at: 7.2 },
    ]);
    this.crouch = new Blend1D([
      { clip: clips.crouchIdle, at: 0 },
      { clip: clips.crouchWalk, at: 1.8 },
    ]);
    this.swim = new Blend1D([
      { clip: clips.swimIdle, at: 0 },
      { clip: clips.swim, at: 1.7 },
    ]);
  }

  /** Current weight of the upper-body aim layer (0..1). */
  get aimBlend(): number {
    return this.aimWeight;
  }

  /** Current weight of the hands-up layer (0..1). */
  get handsUpBlend(): number {
    return this.handsUpWeight;
  }

  /** Locomotion phase (0..1, left foot down at 0). */
  get phase(): number {
    return this.loco.phase;
  }

  /**
   * Phase of the cycle the current state plays (0..1; left foot down at 0, right at 0.5;
   * strokes while swimming), or −1 in states without one (air, climb, dead, seated).
   * Footstep sounds follow it.
   */
  get gaitPhase(): number {
    switch (this.state) {
      case 'locomotion':
        return this.loco.phase;
      case 'crouch':
        return this.crouch.phase;
      case 'swim':
        return this.swim.phase;
      case 'air':
      case 'climb':
      case 'dead':
      case 'seated':
        return -1;
    }
  }

  /** How much foot IK should apply in the current state (0..1). */
  get footPlanting(): number {
    if (this.state !== 'locomotion' && this.state !== 'crouch') return 0;
    return this.fade < 1 ? smoothstep(0, 1, this.fade) : 1;
  }

  /** A landing with the given downward impact speed (m/s). */
  land(impactSpeed: number): void {
    if (impactSpeed < 3) return;
    this.landTime = 0;
    this.landStrength = clamp(impactSpeed / 9, 0.35, 1);
  }

  punch(): void {
    this.playAction('punch');
  }

  /**
   * Plays a one-shot upper-body move. `duration` stretches or squeezes the clip to the move's
   * gameplay length (a 2.2 s reload plays the clip over 2.2 s).
   */
  playAction(name: ActionClip, duration?: number): void {
    const clip = this.clips[name];
    this.action = clip;
    this.actionTime = 0;
    this.actionSpeed = duration && duration > 0 ? clip.duration / duration : 1;
  }

  /** Cancels a one-shot move (weapon switch). */
  stopAction(): void {
    this.actionTime = Infinity;
    this.action = null;
  }

  /** Progress of the current one-shot move (1 when none plays). */
  get actionProgress(): number {
    const a = this.action;
    if (!a || !Number.isFinite(this.actionTime)) return 1;
    return Math.min(1, this.actionTime / a.duration);
  }

  /** Name of the one-shot move playing, or null. */
  get actionName(): string | null {
    return this.action && this.actionTime < this.action.duration ? this.action.name : null;
  }

  /** Small additive kick of the arms and chest (a gunshot). */
  recoil(strength: number): void {
    this.recoilTime = 0;
    this.recoilStrength = clamp01(strength);
  }

  /** Blends from an externally given pose (a ragdoll's last pose) into the animation over `fade` s. */
  snapFrom(pose: Pose, fade: number): void {
    this.from.copy(pose);
    this.last.copy(pose);
    this.fade = 0;
    this.fadeDuration = Math.max(0.05, fade);
  }

  flinch(strength = 1): void {
    this.hitTime = 0;
    this.hitStrength = clamp01(strength);
  }

  update(input: AnimatorInput, dt: number, out: Pose): void {
    const next = this.stateFor(input);
    if (next !== this.state) {
      this.from.copy(this.last);
      this.state = next;
      this.stateTime = 0;
      this.fade = 0;
      this.fadeDuration = FADE_IN[next];
    }
    this.stateTime += dt;
    this.evaluateState(input, dt, this.statePose);

    // Crossfade from the frozen previous output.
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeDuration);
      blendPoses(this.from, this.statePose, smoothstep(0, 1, this.fade), out);
    } else {
      out.copy(this.statePose);
    }

    // Landing overlay (crouches into the impact, recovers over the clip; weaker when moving).
    const land = this.clips.land;
    if (this.landTime < land.duration && (this.state === 'locomotion' || this.state === 'crouch')) {
      const u = this.landTime / land.duration;
      const moving = clamp01(input.speed / 4.6);
      const w = this.landStrength * (1 - 0.6 * moving) * (u < 0.7 ? 1 : 1 - (u - 0.7) / 0.3);
      land.sample(this.landTime, this.tmp);
      blendPoses(out, this.tmp, w, out);
    }
    this.landTime += dt;

    // Arms carry the weapon while not aiming (the rest of the body keeps its locomotion).
    const upperAllowed = this.state === 'locomotion' || this.state === 'crouch';
    if (input.carry !== this.carryStyle && this.carryWeight < 0.05) this.carryStyle = input.carry;
    const carryTarget = upperAllowed && input.carry !== 'none' && input.carry === this.carryStyle ? 1 : 0;
    this.carryWeight += clamp(carryTarget - this.carryWeight, -dt * 6, dt * 6);
    if (this.carryWeight > 0.001 && this.carryStyle !== 'none') {
      const clip =
        this.carryStyle === 'rifle'
          ? this.clips.carryRifle
          : this.carryStyle === 'pistol'
            ? this.clips.carryPistol
            : this.clips.carryMelee;
      clip.sample(this.stateTime, this.tmp);
      const mask = this.carryStyle === 'rifle' ? ARMS_MASK : RIGHT_ARM_MASK;
      blendPoses(out, this.tmp, smoothstep(0, 1, this.carryWeight), out, mask);
    }

    // Upper body: aim stance for the weapon held.
    const aimTarget = input.aiming && upperAllowed && !input.handsUp ? 1 : 0;
    this.aimWeight += clamp(aimTarget - this.aimWeight, -dt * 6, dt * 8);
    if (this.aimWeight > 0.001) {
      this.clips[AIM_CLIP[input.aimStyle]].sample(this.stateTime, this.tmp);
      blendPoses(out, this.tmp, smoothstep(0, 1, this.aimWeight), out, UPPER_MASK);
    }
    // One-shot moves (strikes, throws, reloads).
    const action = this.action;
    if (action && this.actionTime < action.duration && upperAllowed) {
      action.sample(this.actionTime, this.tmp);
      const u = this.actionTime / action.duration;
      blendPoses(out, this.tmp, u < 0.1 ? u / 0.1 : u > 0.85 ? (1 - u) / 0.15 : 1, out, UPPER_MASK);
    }
    this.actionTime += dt * this.actionSpeed;
    // Hands up (surrender).
    const upTarget = input.handsUp && this.state !== 'dead' && this.state !== 'seated' ? 1 : 0;
    this.handsUpWeight += clamp(upTarget - this.handsUpWeight, -dt * 4, dt * 4);
    if (this.handsUpWeight > 0.001) {
      this.clips.handsUp.sample(this.stateTime, this.tmp);
      blendPoses(out, this.tmp, smoothstep(0, 1, this.handsUpWeight), out, UPPER_MASK);
    }

    // Additive flinch and gun recoil.
    const hit = this.clips.hit;
    if (this.hitTime < hit.duration && this.state !== 'dead') {
      hit.sample(this.hitTime, this.tmp2);
      addPose(out, this.tmp2, this.hitStrength, out);
    }
    this.hitTime += dt;
    const recoil = this.clips.recoil;
    if (this.recoilTime < recoil.duration && this.state !== 'dead') {
      recoil.sample(this.recoilTime, this.tmp2);
      addPose(out, this.tmp2, this.recoilStrength, out);
    }
    this.recoilTime += dt;

    // Procedural aim pitch (spread over the spine) and head look.
    if (this.state !== 'dead' && this.state !== 'climb') {
      const pitchDeg = clamp(input.aimPitch, -1.1, 1.1) * RAD2DEG * this.aimWeight;
      if (pitchDeg !== 0) {
        out.addEuler(BONE_INDEX.spine, -pitchDeg * 0.3, 0, 0);
        out.addEuler(BONE_INDEX.chest, -pitchDeg * 0.35, 0, 0);
        out.addEuler(BONE_INDEX.neck, -pitchDeg * 0.2, 0, 0);
      }
      const lookDeg = clamp(input.lookYaw, -1.2, 1.2) * RAD2DEG;
      if (lookDeg !== 0) {
        out.addEuler(BONE_INDEX.neck, 0, lookDeg * 0.4, 0);
        out.addEuler(BONE_INDEX.head, 0, lookDeg * 0.6, 0);
      }
    }
    this.last.copy(out);
  }

  private stateFor(input: AnimatorInput): AnimState {
    if (input.seatedClip) return 'seated';
    switch (input.mode) {
      case 'dead':
        return 'dead';
      case 'climb':
        return 'climb';
      case 'swim':
        return 'swim';
      case 'air':
        return 'air';
      case 'ground':
        return input.crouched ? 'crouch' : 'locomotion';
    }
  }

  private evaluateState(input: AnimatorInput, dt: number, out: Pose): void {
    const c = this.clips;
    switch (this.state) {
      case 'locomotion':
        this.loco.update(input.speed, dt, out);
        return;
      case 'crouch':
        this.crouch.update(input.speed, dt, out);
        return;
      case 'swim':
        this.swim.update(input.speed, dt * Math.max(1, input.speed / 1.7), out);
        return;
      case 'air': {
        // Rising → tucked jump pose; falling → flailing fall pose.
        const w = clamp01((2 - input.verticalSpeed) / 5);
        c.jump.sample(this.stateTime, this.tmp);
        c.fall.sample(this.stateTime, this.tmp2);
        blendPoses(this.tmp, this.tmp2, w, out);
        return;
      }
      case 'climb':
        c.climb.sample(clamp01(input.climbProgress) * c.climb.duration, out);
        return;
      case 'dead':
        c.die.sample(this.stateTime, out);
        return;
      case 'seated': {
        (input.seatedClip === 'sitRide'
          ? c.sitRide
          : input.seatedClip === 'sitPassenger'
            ? c.sitPassenger
            : c.sitDrive
        ).sample(this.stateTime, out);
        // Hands follow the steering: shoulders turn with the wheel, the head looks into the turn.
        const steer = Math.max(-1, Math.min(1, input.steer));
        out.addEuler(BONE_INDEX.chest, 0, -steer * 8, 0);
        out.addEuler(BONE_INDEX.upperArmL, steer * 12, 0, 0);
        out.addEuler(BONE_INDEX.upperArmR, -steer * 12, 0, 0);
        out.addEuler(BONE_INDEX.head, 0, -steer * 12, 0);
        return;
      }
    }
  }
}
