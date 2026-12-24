import { angleDelta, clamp, clamp01, dampAngle, smoothstep } from '../../core/math';
import { Rng } from '../../core/rng';
import { BONE_INDEX, UPPER_BODY_BONES } from '../rig/skeleton-def';
import { Blend1D } from './blend-1d';
import type { Clip, ClipLibrary } from './clip';
import { Footwork } from './footwork';
import { GaitWheel } from './gait-wheel';
import { GestureLayer } from './gesture';
import { hipTurnFor, turnHips } from './hip-turn';
import { NEUTRAL_STYLE, type IdleArms, type MotionStyle } from './motion-style';
import { addPose, blendPoses, boneMask, Pose } from './pose';

export type AnimState = 'locomotion' | 'crouch' | 'air' | 'climb' | 'swim' | 'dead' | 'seated';
/** Upper-body aim pose per kind of weapon. */
export type AimStyle = 'unarmed' | 'melee' | 'pistol' | 'rifle' | 'throw';
/** How the arms carry a weapon while not aiming. */
export type CarryStyle = 'none' | 'melee' | 'pistol' | 'rifle';
/** Where a blow landed, for the hit reaction (L/R = the character's own left and right). */
export type HitReactZone = 'head' | 'torso' | 'pelvis' | 'armL' | 'armR' | 'legL' | 'legR';
/** One-shot upper-body moves (strikes, throws, reloads, pump/bolt cycles). */
export type ActionClip =
  | 'punch'
  | 'jab'
  | 'hook'
  | 'batSwing'
  | 'batOverhead'
  | 'throw'
  | 'reloadPistol'
  | 'reloadRifle'
  | 'pump'
  | 'heave'
  | TalkClip;
/** Gestures of someone speaking (`content/animations.ts`). */
export type TalkClip = 'talkOpen' | 'talkPoint' | 'talkShrug' | 'talkBeat';

/** The way somebody who faces `yaw` moves over the ground (`AnimatorInput.course`). */
export function courseOf(vx: number, vz: number, yaw: number): number {
  return vx === 0 && vz === 0 ? 0 : angleDelta(yaw, Math.atan2(vx, vz));
}

/** What the animation needs to know about the character each frame. */
export interface AnimatorInput {
  mode: 'ground' | 'air' | 'swim' | 'climb' | 'dead';
  /** Horizontal speed, m/s. */
  speed: number;
  /** Way of travel as seen from the body: radians, 0 = straight ahead, + = to the left (see `courseOf`). */
  course: number;
  /** Where the body is drawn in the world (m): standing feet keep their place there. Not a number = from speed and course. */
  x: number;
  z: number;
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
  /** Facing (world yaw, rad): its rate of change leans the body into turns. */
  heading: number;
  /** What they keep doing meanwhile with their hands or the whole body (a clip), see `GestureLayer`. */
  gesture: string | null;
  /** Spares a hurt leg while going forward: 1 = the left one, −1 = the right one, 0 = none. */
  limp: number;
}

export const REQUIRED_CLIPS = [
  'idle',
  'idleWeightL',
  'idleWeightR',
  'idleArmsPockets',
  'idleArmsBehind',
  'idleArmsFolded',
  'crouchIdle',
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
  'heave',
  'talkOpen',
  'talkPoint',
  'talkShrug',
  'talkBeat',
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

/** Standing stances people shift between: weight even, on the left leg, on the right leg. */
const STANCES = ['idle', 'idleWeightL', 'idleWeightR'] as const;
const IDLE_ARMS: Record<Exclude<IdleArms, 'hang'>, ClipName> = {
  pockets: 'idleArmsPockets',
  behind: 'idleArmsBehind',
  folded: 'idleArmsFolded',
};
/** Seconds standing still before the arms settle into the person's habit. */
const ARMS_SETTLE = 1.2;
const STANCE_SHIFT = 1.3;
/** Below this speed (m/s) somebody stands; the first step begins with the left foot under the body at this phase. */
const STILL = 0.1;
const PASSING = 0.27;
/** From a sound gait to a limp and back (s). */
const LIMP_FADE = 0.3;
/** How fast the shown way of travel and the turn of the pelvis follow (1/s). */
const COURSE_EASE = 16;
const HIP_EASE = 10;
const GRAVITY = 9.81;

const UPPER_MASK = boneMask(UPPER_BODY_BONES);
const ARMS_SHOULDERS_MASK = boneMask([
  'clavicleL',
  'upperArmL',
  'lowerArmL',
  'handL',
  'clavicleR',
  'upperArmR',
  'lowerArmR',
  'handR',
]);
const ARMS_MASK = boneMask(['upperArmL', 'lowerArmL', 'handL', 'upperArmR', 'lowerArmR', 'handR']);
const RIGHT_ARM_MASK = boneMask(['upperArmR', 'lowerArmR', 'handR']);
const RAD2DEG = 180 / Math.PI;
/** Hit reaction: the jolt peaks this long after the blow (s) and is gone after REACT_TIME. */
const REACT_PEAK = 0.075;
const REACT_TIME = 0.6;

/** A jolt's weight `t` seconds after the blow: rises to 1 at REACT_PEAK, then dies away. */
function jolt(t: number): number {
  const u = t / REACT_PEAK;
  return u * Math.exp(1 - u);
}

export function emptyAnimatorInput(): AnimatorInput {
  return {
    mode: 'ground',
    speed: 0,
    course: 0,
    x: Number.NaN,
    z: Number.NaN,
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
    heading: 0,
    gesture: null,
    limp: 0,
  };
}

/**
 * Character animation state machine:
 * base state (locomotion and crouch blended by speed and direction, air, climb, swim, death; standing
 * shifts its weight between stances) → the person's style (arm swing, posture, arm carriage) → crossfades →
 * landing overlay → idle arm habit → gesture → weapon carry (arms) → upper-body aim per weapon style →
 * one-shot moves (strikes, throws, reloads) → hands up → additive hit flinch, directional hit
 * reaction per body zone and gun recoil → collapse (dying) → breathing (faster after exertion),
 * leans into acceleration and turns → procedural aim pitch and head look → the pelvis turned toward the
 * way of travel. Allocation-free per update.
 */
export class Animator {
  state: AnimState = 'locomotion';
  /** Seconds in the current state. */
  stateTime = 0;
  private readonly clips: Record<ClipName, Clip>;
  private readonly upright: GaitWheel;
  /** Made for those who need it: the left leg hurt, the right one. */
  private limps: { left: GaitWheel; right: GaitWheel } | null = null;
  /** Walking and running as they do it now. */
  private loco: GaitWheel;
  private limp = 0;
  private readonly crouch: GaitWheel;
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
  // Directional hit reaction: zone, push in the body frame (back, left), strength, twist sign.
  private reactTime = Infinity;
  private reactZone: HitReactZone = 'torso';
  private reactBack = 0;
  private reactLeft = 0;
  private reactStrength = 0;
  private reactTwist = 1;
  /**
   * Dying: 0 = standing … 1 = slumped (knees give, the pelvis drops, the head and arms go limp).
   * Set by the owner each frame; `collapseForward` leans the slump forward (shot from behind).
   */
  collapse = 0;
  collapseForward = 0;
  private aimWeight = 0;
  private carryWeight = 0;
  private carryStyle: CarryStyle = 'none';
  private handsUpWeight = 0;
  /** Phoning, pointing, sitting on a bench … */
  readonly gestures: GestureLayer;

  /** Body height relative to the 1.8 m reference: scales cadence and pelvis offsets. */
  private readonly scale: number;
  private readonly style: MotionStyle;
  private readonly rng: Rng;
  /** Way of travel as shown, and how far the pelvis has turned toward it (radians, + = to the left). */
  private course = 0;
  private hipTurn = 0;
  /** Off for people too far away to see their feet. */
  footwork = true;
  private readonly feet = new Footwork();
  private still = true;
  // Standing: the stance pose (blended while shifting weight), its clock and the next shift.
  private readonly idlePose = new Pose();
  private idleClock = 0;
  private stance = 0;
  private prevStance = 0;
  private stanceFade = 1;
  private stanceTimer: number;
  /** Seconds standing still (the idle arm habit settles in after a moment). */
  private stillTime = 0;
  private idleArmsWeight = 0;
  // Body dynamics: smoothed acceleration (m/s², ahead and to the left), exertion and the breath cycle.
  private lastVx = Number.NaN;
  private lastVz = Number.NaN;
  private pushAhead = 0;
  private pushLeft = 0;
  private exertion = 0;
  private breathPhase: number;

  constructor(
    private readonly library: ClipLibrary,
    options: { scale?: number; style?: MotionStyle } = {},
  ) {
    this.scale = options.scale ?? 1;
    this.style = options.style ?? NEUTRAL_STYLE;
    this.rng = new Rng(`anim:${Math.round(this.style.seed * 0xffffffff)}`);
    this.stance = this.rng.int(0, STANCES.length);
    this.prevStance = this.stance;
    this.stanceTimer = this.rng.range(1, this.style.shiftEvery);
    this.idleClock = this.rng.range(0, 30);
    this.breathPhase = this.rng.next();
    this.gestures = new GestureLayer(library, this.scale);
    const clips = {} as Record<ClipName, Clip>;
    for (const name of REQUIRED_CLIPS) {
      const clip = library[name];
      if (!clip) throw new Error(`Animator: missing clip "${name}"`);
      clips[name] = clip;
    }
    this.clips = clips;
    this.upright = this.loco = new GaitWheel(library, clips.idle);
    this.crouch = new GaitWheel(library, clips.crouchIdle, 'crouched');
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
        return this.loco.beat;
      case 'crouch':
        return this.crouch.beat;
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
    return (this.fade < 1 ? smoothstep(0, 1, this.fade) : 1) * (1 - this.gestures.raised);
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

  /**
   * Reacts to a blow at `zone` travelling along (back, left) in the body frame — +back pushes the
   * body backward (hit from the front), +left toward its own left: a quick jolt of the part that
   * was hit (the head snaps back, the torso rocks and twists, an arm is thrown back, a leg buckles)
   * that settles within REACT_TIME. A new blow replaces the last.
   */
  hitReact(zone: HitReactZone, back: number, left: number, strength: number): void {
    const len = Math.hypot(back, left);
    this.reactTime = 0;
    this.reactZone = zone;
    this.reactBack = len > 1e-6 ? back / len : 1;
    this.reactLeft = len > 1e-6 ? left / len : 0;
    this.reactStrength = clamp01(strength);
    this.reactTwist = this.rng.chance(0.5) ? 1 : -1;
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
    this.updateCourse(input, dt);
    this.updateLimp(input);
    this.updateStance(input, dt);
    this.startWalking(input);
    this.evaluateState(input, dt, this.statePose);
    // Clips move the pelvis in reference metres: scale to this body.
    for (let k = 0; k < 3; k++) this.statePose.hips[k] *= this.scale;
    if (this.state === 'locomotion' || this.state === 'crouch') this.applyStyle(input, this.statePose);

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

    // Standing still for a moment: the arms settle into the person's habit.
    const habit = this.style.idleArms;
    if (habit !== 'hang') {
      const free =
        this.state === 'locomotion' &&
        input.carry === 'none' &&
        !input.aiming &&
        !input.handsUp &&
        input.gesture === null &&
        !this.acting;
      const target = free && this.stillTime > ARMS_SETTLE ? 1 : 0;
      this.idleArmsWeight += clamp(target - this.idleArmsWeight, -dt / 0.35, dt / 0.9);
      if (this.idleArmsWeight > 0.001) {
        this.clips[IDLE_ARMS[habit]].sample(0, this.tmp);
        blendPoses(out, this.tmp, smoothstep(0, 1, this.idleArmsWeight), out, ARMS_SHOULDERS_MASK);
      }
    }

    const upperAllowed = this.state === 'locomotion' || this.state === 'crouch';
    const handsFree =
      this.state === 'locomotion' && input.carry === 'none' && !input.aiming && !input.handsUp;
    this.gestures.update(handsFree ? input.gesture : null, input.speed < STILL, dt, out);

    // Arms carry the weapon while not aiming (the rest of the body keeps its locomotion).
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
    if (this.reactTime < REACT_TIME && this.state !== 'dead') this.applyReaction(out);
    this.reactTime += dt;
    if (this.collapse > 0 && this.state !== 'dead') this.applyCollapse(out);

    this.applyDynamics(input, dt, out);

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
    if (this.hipTurn !== 0) turnHips(out, this.hipTurn);
    this.placeFeet(input, dt, out);
  }

  /** Feet that stand stay where they are while somebody starts, stops or turns. */
  private placeFeet(input: AnimatorInput, dt: number, out: Pose): void {
    const wheel = this.state === 'locomotion' ? this.loco : this.state === 'crouch' ? this.crouch : null;
    if (!wheel || !this.footwork || this.collapse > 0 || this.fade < 1 || this.gestures.whole > 0) {
      this.feet.release();
      return;
    }
    const shifting = this.stanceFade < 1 && this.state === 'locomotion';
    this.feet.update(out, input, wheel, dt, this.scale, shifting);
  }

  /** The first step: one foot swings past the other one, which bears the weight. Sideways the foot on that side goes first. */
  private startWalking(input: AnimatorInput): void {
    const still = input.speed < STILL;
    if (this.still && !still) {
      const sideways = Math.sin(this.course);
      const left = Math.abs(sideways) > 0.5 ? sideways > 0 : this.stance === 2;
      this.loco.beat = this.crouch.beat = left ? PASSING + 0.5 : PASSING;
    }
    this.still = still;
  }

  /** The way of travel and the turn of the pelvis toward it follow what the motor does, a moment later. */
  private updateCourse(input: AnimatorInput, dt: number): void {
    const walking = this.state === 'locomotion' || this.state === 'crouch';
    // From standing (and at once after turning round on the spot) the new way counts immediately.
    this.course =
      input.speed < 0.3 || !walking ? input.course : dampAngle(this.course, input.course, COURSE_EASE, dt);
    const target = walking ? hipTurnFor(this.course) * clamp01(input.speed / 0.9) : 0;
    this.hipTurn += (target - this.hipTurn) * (1 - Math.exp(-HIP_EASE * dt));
    if (Math.abs(this.hipTurn) < 1e-3 && target === 0) this.hipTurn = 0;
  }

  /** Changes over to the gaits that spare the hurt leg, or back; they only go ahead. */
  private updateLimp(input: AnimatorInput): void {
    const ahead = Math.abs(this.course) < (this.loco === this.upright ? 0.6 : 0.9);
    this.limp = Math.sign(input.limp);
    let wheel = this.upright;
    if (this.limp !== 0 && ahead) {
      this.limps ??= {
        left: new GaitWheel(this.library, this.clips.idle, 'limpL'),
        right: new GaitWheel(this.library, this.clips.idle, 'limpR'),
      };
      wheel = this.limp > 0 ? this.limps.left : this.limps.right;
    }
    if (wheel === this.loco) return;
    wheel.beat = this.loco.beat;
    this.loco = wheel;
    if (this.state !== 'locomotion' || input.speed < STILL) return;
    this.from.copy(this.last);
    this.fade = 0;
    this.fadeDuration = LIMP_FADE;
  }

  private get acting(): boolean {
    return this.action !== null && this.actionTime < this.action.duration;
  }

  /** Standing: shifts the weight between stances now and then (the idle pose of the blend). */
  private updateStance(input: AnimatorInput, dt: number): void {
    const standing = this.state === 'locomotion' && input.speed < 0.15;
    this.stillTime = standing ? this.stillTime + dt : 0;
    this.idleClock += dt;
    if (standing && this.limp !== 0) {
      // On the good leg, and nowhere else.
      const good = this.limp > 0 ? 2 : 1;
      if (this.stance !== good && this.stanceFade >= 1) {
        this.prevStance = this.stance;
        this.stance = good;
        this.stanceFade = 0;
      }
    } else if (standing && this.stanceFade >= 1) {
      this.stanceTimer -= dt;
      if (this.stanceTimer <= 0) {
        // People mostly stand on one leg or the other, now and then evenly.
        const from = this.stance;
        this.prevStance = from;
        this.stance = from === 0 ? (this.rng.chance(0.5) ? 1 : 2) : this.rng.chance(0.35) ? 0 : 3 - from;
        this.stanceFade = 0;
        const every = this.style.shiftEvery;
        this.stanceTimer = clamp(this.rng.gaussian(every, every * 0.35), 3, 30);
      }
    }
    if (this.stanceFade < 1) this.stanceFade = Math.min(1, this.stanceFade + dt / STANCE_SHIFT);
    // Only while the blend can use it (below the slowest gait).
    if (this.state !== 'locomotion' || input.speed >= this.loco.slowest) return;
    this.clips[STANCES[this.stance]].sample(this.idleClock, this.idlePose);
    if (this.stanceFade < 1) {
      this.clips[STANCES[this.prevStance]].sample(this.idleClock, this.tmp2);
      blendPoses(this.tmp2, this.idlePose, smoothstep(0, 1, this.stanceFade), this.idlePose);
    }
  }

  /** The person's carriage: arm swing about its mean, posture, shoulders, arms off the body. */
  private applyStyle(input: AnimatorInput, pose: Pose): void {
    const st = this.style;
    if (this.state === 'locomotion' && input.speed > 0.05 && st.armSwing !== 1) {
      // Half a cycle on each arm is at the other end of its swing: the mean is the carriage.
      this.loco.sampleShifted(0.5, this.tmp, ARMS_SHOULDERS_MASK);
      blendPoses(pose, this.tmp, 0.5, this.tmp, ARMS_SHOULDERS_MASK);
      blendPoses(this.tmp, pose, st.armSwing, pose, ARMS_SHOULDERS_MASK);
    }
    const B = BONE_INDEX;
    pose.addEuler(B.spine, st.stoop * 0.35, 0, 0);
    pose.addEuler(B.chest, st.stoop * 0.65, 0, 0);
    // The head juts forward with the neck and tips back to keep the gaze level.
    pose.addEuler(B.neck, st.headForward, 0, 0);
    pose.addEuler(B.head, -(st.stoop + st.headForward) * 0.9, 0, 0);
    pose.addEuler(B.clavicleL, 0, -st.shoulders, 0);
    pose.addEuler(B.clavicleR, 0, st.shoulders, 0);
    // Arms hang plumb from a stooped chest, held off the body by the build.
    pose.addEuler(B.upperArmL, st.stoop * 0.8, 0, st.armOut);
    pose.addEuler(B.upperArmR, st.stoop * 0.8, 0, -st.armOut);
    pose.addEuler(B.lowerArmL, -st.elbow, 0, 0);
    pose.addEuler(B.lowerArmR, -st.elbow, 0, 0);
  }

  /** The directional hit reaction (see `hitReact`). */
  private applyReaction(out: Pose): void {
    const B = BONE_INDEX;
    const k = this.reactStrength * jolt(this.reactTime);
    const b = this.reactBack * k;
    const l = this.reactLeft * k;
    const tw = this.reactTwist * k;
    const s = this.scale;
    switch (this.reactZone) {
      case 'head':
        // The head snaps along the blow; the body flinches under it.
        out.addEuler(B.neck, -10 * b, 6 * tw, -6 * l);
        out.addEuler(B.head, -24 * b, 10 * tw, -14 * l);
        out.addEuler(B.spine, -5 * b, 0, -3 * l);
        out.addEuler(B.chest, -4 * b, 0, 0);
        this.startle(out, k * 1.2);
        out.hips[1] -= 0.04 * k * s;
        return;
      case 'torso':
      case 'pelvis': {
        // Rocked along the blow and twisted; the head lags, the knees give a little.
        const low = this.reactZone === 'pelvis';
        out.addEuler(B.hips, low ? -8 * b : -2 * b, low ? 6 * tw : 0, low ? -6 * l : 0);
        out.addEuler(B.spine, -12 * b, 8 * tw, -8 * l);
        out.addEuler(B.chest, -10 * b, 6 * tw, -5 * l);
        out.addEuler(B.neck, 6 * b, 0, 4 * l);
        out.addEuler(B.head, 4 * b, -4 * tw, 4 * l);
        this.startle(out, k);
        this.buckle(out, k * (low ? 0.8 : 0.45), k * (low ? 0.8 : 0.45));
        return;
      }
      case 'armL':
      case 'armR': {
        // That arm is thrown back along the blow and the shoulder turns with it.
        const left = this.reactZone === 'armL';
        const m = left ? 1 : -1;
        const arm = 18 + 10 * Math.abs(b);
        out.addEuler(left ? B.clavicleL : B.clavicleR, 0, 14 * m * k, 6 * m * k);
        out.addEuler(left ? B.upperArmL : B.upperArmR, arm * k, 0, 12 * m * k);
        out.addEuler(left ? B.lowerArmL : B.lowerArmR, -24 * k, 0, 0);
        out.addEuler(B.chest, -4 * b, 12 * m * k, -4 * l);
        out.addEuler(B.spine, -3 * b, 5 * m * k, 0);
        out.addEuler(B.head, 0, -6 * m * k, 0);
        return;
      }
      case 'legL':
      case 'legR': {
        // The leg buckles: the knee gives, that side of the pelvis drops, arms out for balance.
        const left = this.reactZone === 'legL';
        this.buckle(out, left ? k * 1.6 : k * 0.3, left ? k * 0.3 : k * 1.6);
        out.addEuler(B.hips, 0, 0, (left ? -7 : 7) * k);
        out.addEuler(B.spine, 9 * k, 0, (left ? 5 : -5) * k);
        out.addEuler(B.chest, 5 * k, 0, 0);
        out.addEuler(B.upperArmL, -8 * k, 0, 16 * k);
        out.addEuler(B.upperArmR, -8 * k, 0, -16 * k);
        return;
      }
    }
  }

  /** Startled arms: drawn up and in, elbows bent (weight k). */
  private startle(out: Pose, k: number): void {
    const B = BONE_INDEX;
    out.addEuler(B.clavicleL, 0, 0, 8 * k);
    out.addEuler(B.clavicleR, 0, 0, -8 * k);
    out.addEuler(B.upperArmL, -12 * k, 0, 10 * k);
    out.addEuler(B.upperArmR, -12 * k, 0, -10 * k);
    out.addEuler(B.lowerArmL, -22 * k, 0, 0);
    out.addEuler(B.lowerArmR, -22 * k, 0, 0);
  }

  /**
   * Knees give way (weights per leg): thigh forward, shin back by twice as much, foot kept flat,
   * the pelvis lowered to match.
   */
  private buckle(out: Pose, kl: number, kr: number): void {
    const B = BONE_INDEX;
    const deg = 14;
    out.addEuler(B.upperLegL, -deg * kl, 0, 0);
    out.addEuler(B.lowerLegL, 2 * deg * kl, 0, 0);
    out.addEuler(B.footL, -deg * kl, 0, 0);
    out.addEuler(B.upperLegR, -deg * kr, 0, 0);
    out.addEuler(B.lowerLegR, 2 * deg * kr, 0, 0);
    out.addEuler(B.footR, -deg * kr, 0, 0);
    // Two 0.45 m leg segments at `deg`: the hip comes down by 0.9 (1 − cos).
    out.hips[1] -= 0.9 * (1 - Math.cos((deg * Math.PI) / 180)) * Math.max(kl, kr) * this.scale;
  }

  /** The dying slump (`collapse`): knees give, the pelvis sinks, the head and arms go limp. */
  private applyCollapse(out: Pose): void {
    const B = BONE_INDEX;
    const c = smoothstep(0, 1, clamp01(this.collapse));
    // Arms fall to the sides (toward the hanging stance), the hands drop.
    this.clips.idle.sample(0, this.tmp);
    blendPoses(out, this.tmp, 0.75 * c, out, ARMS_SHOULDERS_MASK);
    const deg = 42 * c;
    out.addEuler(B.upperLegL, -deg, 0, 3 * c);
    out.addEuler(B.lowerLegL, 2 * deg, 0, 0);
    out.addEuler(B.footL, -deg, 0, 0);
    out.addEuler(B.upperLegR, -deg * 0.85, 0, -3 * c);
    out.addEuler(B.lowerLegR, 2 * deg * 0.85, 0, 0);
    out.addEuler(B.footR, -deg * 0.85, 0, 0);
    out.hips[1] -= 0.9 * (1 - Math.cos((deg * Math.PI) / 180)) * this.scale;
    // The torso folds over the bent legs (further when hit from behind), the head drops.
    const fwd = 10 + 14 * clamp01(this.collapseForward);
    out.addEuler(B.hips, fwd * 0.5 * c, 0, 0);
    out.addEuler(B.spine, fwd * c, 0, 0);
    out.addEuler(B.chest, fwd * 0.6 * c, 0, 0);
    out.addEuler(B.neck, 18 * c, 0, 0);
    out.addEuler(B.head, 14 * c, 8 * c * this.reactTwist, 0);
    out.addEuler(B.clavicleL, 0, 0, -6 * c);
    out.addEuler(B.clavicleR, 0, 0, 6 * c);
  }

  /** Breathing (deeper and faster after exertion) and leans into acceleration and turns. */
  private applyDynamics(input: AnimatorInput, dt: number, out: Pose): void {
    const B = BONE_INDEX;
    if (dt > 0) {
      // Acceleration over the ground, seen from the body: starting, stopping and turning alike.
      const way = input.heading + input.course;
      const vx = Math.sin(way) * input.speed;
      const vz = Math.cos(way) * input.speed;
      if (Number.isNaN(this.lastVx)) {
        this.lastVx = vx;
        this.lastVz = vz;
      }
      const ax = clamp((vx - this.lastVx) / dt, -20, 20);
      const az = clamp((vz - this.lastVz) / dt, -20, 20);
      const sin = Math.sin(input.heading);
      const cos = Math.cos(input.heading);
      const k = Math.min(1, dt * 7);
      this.pushAhead += (ax * sin + az * cos - this.pushAhead) * k;
      this.pushLeft += (ax * cos - az * sin - this.pushLeft) * k;
      this.lastVx = vx;
      this.lastVz = vz;
    }
    if (this.state === 'dead') return;

    // Exertion builds over a few seconds of running and fades over half a minute.
    const effort =
      this.state === 'locomotion' || this.state === 'swim' ? clamp01((input.speed - 2.2) / 4.5) : 0;
    this.exertion += (effort - this.exertion) * Math.min(1, dt / (effort > this.exertion ? 6 : 25));
    const st = this.style;
    this.breathPhase = (this.breathPhase + (dt * st.breathRate * (1 + 1.8 * this.exertion)) / 60) % 1;
    const u = this.breathPhase;
    // Inhale over 40 % of the cycle, a slower exhale.
    const b = u < 0.4 ? smoothstep(0, 1, u / 0.4) : 1 - smoothstep(0, 1, (u - 0.4) / 0.6);
    const depth = st.breathDepth * (1 + 1.6 * this.exertion) * b;
    out.addEuler(B.spine, -depth * 0.3, 0, 0);
    out.addEuler(B.chest, -depth * 0.7, 0, 0);
    out.addEuler(B.neck, depth * 0.6, 0, 0);
    out.addEuler(B.clavicleL, 0, 0, depth * 0.9);
    out.addEuler(B.clavicleR, 0, 0, -depth * 0.9);

    if (this.state !== 'locomotion') return;
    // Lean into the acceleration, the eyes kept level: forward (back while braking) …
    const forward = clamp(Math.atan(this.pushAhead / GRAVITY) * RAD2DEG * 0.6, -8, 10);
    // … and to the side, in a turn as well (to the left: Z−).
    const side = -clamp(Math.atan(this.pushLeft / GRAVITY) * RAD2DEG * 0.7, -12, 12);
    if (forward !== 0 || side !== 0) {
      out.addEuler(B.hips, 0, 0, side * 0.35);
      out.addEuler(B.spine, forward * 0.45, 0, side * 0.35);
      out.addEuler(B.chest, forward * 0.35, 0, side * 0.2);
      out.addEuler(B.head, -forward * 0.5, 0, -side * 0.6);
    }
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
        this.loco.update(input.speed, this.course - this.hipTurn, dt, out, this.scale, this.idlePose);
        return;
      case 'crouch':
        this.crouch.update(input.speed, this.course - this.hipTurn, dt, out, this.scale);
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
