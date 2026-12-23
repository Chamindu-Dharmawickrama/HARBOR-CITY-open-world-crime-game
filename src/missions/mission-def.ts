import type { CharacterAppearance } from '../characters/rig/appearance';
import type { DistrictId } from '../world/gen/types';

/**
 * Story missions as plain, serialisable data (the content DSL in src/content/missions builds
 * these; JSON works too). A mission is a list of steps (objectives) run in order by the
 * `MissionRunner`. Steps start with actions (spawn actors, dialogue, AI driving orders, help
 * text), complete when their objective is met, and may carry triggers, fail rules, a time limit
 * and a checkpoint (where a retry starts). Every id a mission refers to is checked by
 * `validateMission`.
 *
 * Units: metres, seconds. Places are ids of `PlaceDef`s, resolved in the generated city.
 */

// ---- places and characters ---------------------------------------------------------------------

/**
 * Where a place is put in the generated city: the nearest well-connected sidewalk node, the
 * nearest ordinary street lane (a point on it, facing along it), the nearest kerb parking spot
 * (falls back to a lane), the ground at a raw point, the middle of the flat roof of the building
 * nearest the point (`height` limits which buildings), open water (`clearance` metres from any
 * shore), or a boat mooring beside a pier.
 */
export type PlaceKind = 'sidewalk' | 'lane' | 'curb' | 'point' | 'roof' | 'water' | 'mooring';

export interface PlaceDef {
  readonly id: string;
  /** Shown to the player ("Marla's yard"). */
  readonly name: string;
  readonly district: DistrictId;
  readonly kind: PlaceKind;
  /** The place is snapped to the qualifying spot nearest this point. */
  readonly near: { readonly x: number; readonly z: number };
  /**
   * Optional: only spots `min`..`max` m from another (earlier) place qualify; with `clear`, the
   * straight line to it must not cross a building (a walk the player can see); with `side`, it lies
   * ahead of or behind the other place along that place's facing.
   */
  readonly from?: {
    readonly place: string;
    readonly min: number;
    readonly max: number;
    readonly clear?: boolean;
    readonly side?: 'ahead' | 'behind';
  };
  /** Roof places: building height range (m above its base). */
  readonly height?: readonly [number, number];
  /** Water places: open water at least this far from any shore (m, default 25). */
  readonly clearance?: number;
}

/** A named person of the story (speaker of dialogue lines, look of a spawned person). */
export interface StoryCharacterDef {
  readonly id: string;
  readonly name: string;
  /** Subtitle colour of the speaker's name (CSS hex, e.g. '#ffb547'). */
  readonly colour: string;
  /** How they look when they appear in person (null: only heard, e.g. the player). */
  readonly look: CharacterAppearance | null;
}

// ---- actors ----------------------------------------------------------------------------------------

/** What floats over an actor while its mission runs. */
export type MarkerKind = 'target' | 'friend' | 'vehicle' | 'none';

interface ActorBase {
  /** Unique within the mission; steps and conditions refer to actors by id. */
  readonly id: string;
  /** Place id where it appears. */
  readonly at: string;
  /** Offset from the place in its frame: metres to the right and forward (default 0, 0). */
  readonly offset?: readonly [number, number];
  /** Facing relative to the place's yaw (radians, default 0). */
  readonly facing?: number;
  /** Shown in objective texts ("Benny's van"). */
  readonly label?: string;
  readonly marker?: MarkerKind;
  /** Kill objectives and conditions can name a group instead of every member. */
  readonly group?: string;
}

export interface VehicleActorDef extends ActorBase {
  readonly kind: 'vehicle';
  /** Vehicle model id (content/vehicles.ts). */
  readonly model: string;
  readonly colour?: number;
  readonly locked?: boolean;
  readonly engineOn?: boolean;
  /** Character id of an NPC at the wheel ('random' for a stranger), or none. */
  readonly driver?: string;
  /** Engine health at the start, as a fraction of the model's durability (default 1). */
  readonly health?: number;
  /** Share of every knock its engine feels, in (0, 1] (default 1: a car the story needs takes less). */
  readonly frailty?: number;
}

export interface PersonActorDef extends ActorBase {
  readonly kind: 'person';
  /** Story character id (their look comes from the character catalogue). */
  readonly character: string;
  /** Cannot be killed (someone the story still needs). */
  readonly safe?: boolean;
}

export interface EnemyActorDef extends ActorBase {
  readonly kind: 'enemy';
  /** Fighter type id (content/enemies.ts). */
  readonly enemy: string;
  /** Looks like this story character (a named boss or bodyguard) instead of a stranger. */
  readonly character?: string;
  /** Health multiplier (bosses; default 1). */
  readonly toughness?: number;
  /** Cannot be killed: gives up once health is down to this fraction (the story needs them alive). */
  readonly yieldAt?: number;
}

export interface PickupActorDef extends ActorBase {
  readonly kind: 'pickup';
}

/** A helicopter that comes down out of the sky and lands at its place (no physics). */
export interface HeliActorDef extends ActorBase {
  readonly kind: 'heli';
  readonly colour?: number;
}

export type SceneryModel = 'ferry' | 'coffeeCart';

/** Something to look at: a ferry sailing straight ahead at `speed` (m/s), a coffee cart on the sidewalk. */
export interface SceneryActorDef extends ActorBase {
  readonly kind: 'scenery';
  readonly model: SceneryModel;
  readonly speed?: number;
}

export type ActorDef =
  VehicleActorDef | PersonActorDef | EnemyActorDef | PickupActorDef | HeliActorDef | SceneryActorDef;
export type ActorKind = ActorDef['kind'];

// ---- dialogue ------------------------------------------------------------------------------------

export interface LineDef {
  /** Story character id. */
  readonly speaker: string;
  readonly text: string;
  /** Seconds on screen (default: from the text length). */
  readonly seconds?: number;
  /** 'muffled': heard through a closed car trunk; 'stranger': so too, and the subtitle does not say who. */
  readonly tone?: 'muffled' | 'stranger';
}

// ---- cutscene cameras ------------------------------------------------------------------------------

/** Which side of the line between two people the camera takes: 1 = right of the first one's view of the second. */
export type ShotSide = 1 | -1;

interface CameraBase {
  /** Vertical field of view (degrees, default 40). */
  readonly fov?: number;
  /** The camera moves this far toward what it looks at over the shot (m; negative: pulls back). */
  readonly push?: number;
}

/**
 * How a shot is framed. Cameras are computed from where people stand when the shot starts, so a
 * scene works at whatever spot its place resolved to:
 * `close` one face, seen from the side of `from` (whom they talk to); `over` a face past the
 * shoulder of `from`; `two` two people side-on, `distance` away; `frame` a free camera, with `eye` and `look`
 * in metres [right, up, forward] in the frame of a place or an actor.
 */
export type CameraDef =
  | (CameraBase & {
      readonly kind: 'close';
      readonly who: string;
      readonly from: string;
      readonly side?: ShotSide;
      readonly distance?: number;
      /** Eye height above the face (m; negative looks up at them). */
      readonly rise?: number;
    })
  | (CameraBase & {
      readonly kind: 'over';
      readonly who: string;
      readonly from: string;
      readonly side?: ShotSide;
    })
  | (CameraBase & {
      readonly kind: 'two';
      readonly who: string;
      readonly and: string;
      readonly side?: ShotSide;
      readonly distance?: number;
      readonly rise?: number;
    })
  | (CameraBase & {
      readonly kind: 'frame';
      /** Place or actor id ('player' for the player). */
      readonly at: string;
      readonly eye: readonly [right: number, up: number, forward: number];
      readonly look: readonly [right: number, up: number, forward: number];
    });

/** One camera setup of a cutscene. It ends when its lines are spoken and `seconds` have passed. */
export interface ShotDef {
  readonly camera: CameraDef;
  readonly lines?: readonly LineDef[];
  /** Shortest time on screen (s). */
  readonly seconds?: number;
  /** Runs as the shot starts (people appear, turn, walk off). */
  readonly do?: readonly ActionDef[];
  /** The shot is left out unless this holds when its turn comes. */
  readonly when?: Condition;
  /** Black screen: `in` fades up from black, `out` fades to black, `black` stays black. */
  readonly fade?: 'in' | 'out' | 'black';
  /** Dark edges around the picture: looking out of a car trunk. */
  readonly mask?: 'trunk';
}

export interface ChoiceOptionDef {
  readonly id: string;
  /** On the card: what the player does, and what it means for them. */
  readonly label: string;
  readonly detail: string;
  readonly do?: readonly ActionDef[];
}

// ---- conditions (triggers and fail rules) -------------------------------------------------------

/** 'player' or an actor id. */
export type Who = string;

export type Condition =
  /** `who` within `radius` of a place or an actor (2D, with a vertical tolerance). */
  | {
      readonly kind: 'near';
      readonly who: Who;
      readonly place?: string;
      readonly actor?: string;
      readonly radius: number;
    }
  /** `who` farther than `distance` from a place or an actor. */
  | {
      readonly kind: 'far';
      readonly who: Who;
      readonly place?: string;
      readonly actor?: string;
      readonly distance: number;
    }
  /** Seconds since the step started. */
  | { readonly kind: 'after'; readonly seconds: number }
  /** A person or enemy is dead; a vehicle is wrecked (only once it exists). */
  | { readonly kind: 'dead'; readonly actor: string }
  /** Health (people) or engine health (vehicles) at or below a fraction. */
  | { readonly kind: 'health'; readonly actor: string; readonly below: number }
  /** Every listed actor / group member is dead, surrendered, fled or gone. */
  | { readonly kind: 'cleared'; readonly targets: readonly string[] }
  /** The player is in a vehicle (a given actor, or any). */
  | { readonly kind: 'inVehicle'; readonly vehicle?: string }
  /** Heat level within [min, max]. */
  | { readonly kind: 'heat'; readonly min?: number; readonly max?: number }
  /** No dialogue line is playing or queued. */
  | { readonly kind: 'dialogueDone' }
  /** Any listed enemy (or group member) has noticed the player at some point of this attempt. */
  | { readonly kind: 'alerted'; readonly targets: readonly string[] }
  /** A person actor sits in the player's vehicle (or in the given vehicle actor). */
  | { readonly kind: 'aboard'; readonly actor: string; readonly vehicle?: string }
  /** The player took this option of an earlier choice step. */
  | { readonly kind: 'chose'; readonly step: string; readonly option: string }
  | { readonly kind: 'all'; readonly of: readonly Condition[] }
  | { readonly kind: 'any'; readonly of: readonly Condition[] }
  | { readonly kind: 'not'; readonly of: Condition };

/** The mission fails with `reason` once `when` has held for `for` seconds (default at once). */
export interface FailRule {
  readonly when: Condition;
  readonly for?: number;
  readonly reason: string;
}

// ---- actions ---------------------------------------------------------------------------------------

export type DriveStyle = 'calm' | 'flee';

export type ActionDef =
  | { readonly kind: 'spawn'; readonly actor: ActorDef }
  | { readonly kind: 'remove'; readonly actor: string }
  | { readonly kind: 'say'; readonly lines: readonly LineDef[] }
  /**
   * An AI driver takes the vehicle to a place along the roads (and stops there). Boats steer
   * straight across the water through the `via` places in order, then to `to`.
   */
  | {
      readonly kind: 'drive';
      readonly vehicle: string;
      readonly to: string;
      readonly speed: number;
      readonly style?: DriveStyle;
      readonly via?: readonly string[];
    }
  | { readonly kind: 'stop'; readonly vehicle: string }
  /**
   * The drivers of these vehicles (actor ids or groups) hunt the player's car and ram it, up to
   * `speed` (m/s), until `stop`. They catch up out of view when they fall far behind.
   */
  | { readonly kind: 'pursue'; readonly targets: readonly string[]; readonly speed: number }
  /** A person walks to a place (or an actor), with an offset in its frame, then turns to `toward`. */
  | {
      readonly kind: 'walk';
      readonly actor: string;
      readonly to: string;
      readonly offset?: readonly [number, number];
      readonly speed?: number;
      readonly toward?: Who;
    }
  /**
   * Puts a person, a car or the player (on foot) on their mark at once: only behind a cut or a black
   * screen. A car points the way its place faces.
   */
  | {
      readonly kind: 'mark';
      readonly actor: Who;
      readonly at: string;
      readonly offset?: readonly [number, number];
      readonly toward?: Who;
    }
  /** A person (or the player) turns to face someone. */
  | { readonly kind: 'face'; readonly actor: Who; readonly toward: Who }
  /** A one-off sound at an actor, a place or the player ('player'). */
  | { readonly kind: 'sound'; readonly sound: SoundCue; readonly at: string }
  /** The driver gets out and runs. */
  | { readonly kind: 'bail'; readonly vehicle: string }
  /** Enemies (actor ids or groups) learn where the player is and attack. */
  | { readonly kind: 'attack'; readonly targets: readonly string[] }
  | { readonly kind: 'give'; readonly weapon: string; readonly ammo: number }
  /** A tutorial / hint box; `{action}` tokens become the bound key ("{interact}" → "F"). */
  | { readonly kind: 'help'; readonly text: string; readonly seconds?: number }
  /** Raises the heat to at least this level. */
  | { readonly kind: 'heat'; readonly level: number }
  /**
   * Moves the player on foot to a place (stairs, a lift). With `back`, a mission that is given up
   * while the player is still up there puts them at that place (the way down).
   */
  | { readonly kind: 'teleport'; readonly place: string; readonly back?: string }
  /** A person actor gets into the player's vehicle (or the given vehicle actor) as a passenger. */
  | { readonly kind: 'board'; readonly actor: string; readonly vehicle?: string }
  /** A passenger gets out and stands beside the vehicle. */
  | { readonly kind: 'alight'; readonly actor: string }
  /** Sets the time of day (hours, 0..24). */
  | { readonly kind: 'clock'; readonly hours: number }
  /** Pays extra money now, with a note on the screen. */
  | { readonly kind: 'bonus'; readonly amount: number; readonly text: string };

/** Story sounds an action can play. */
export const SOUND_CUES = ['trunkThump', 'trunkOpen', 'trunkShut', 'foghorn', 'carDoor'] as const;
export type SoundCue = (typeof SOUND_CUES)[number];

/** Runs `do` once while its step is active, after `when` has held for `for` seconds. */
export interface TriggerDef {
  readonly when: Condition;
  readonly for?: number;
  readonly do: readonly ActionDef[];
}

/**
 * Where a retry starts. On the first pass the step simply records it; on a retry every mission
 * actor is cleared, `spawn` and `actions` run, the player is put at `player.place` (or in the
 * `player.vehicle` actor), and the step starts again.
 */
export interface CheckpointDef {
  readonly player: { readonly place: string; readonly vehicle?: string };
  readonly spawn?: readonly ActorDef[];
  readonly actions?: readonly ActionDef[];
}

// ---- steps (objectives) ----------------------------------------------------------------------------

export type TravelMode = 'foot' | 'vehicle' | 'any';

interface StepBase {
  /** Unique within the mission. */
  readonly id: string;
  /** Objective text on the HUD ('' or none: no objective shown). */
  readonly text?: string;
  readonly start?: readonly ActionDef[];
  /** Run when the objective is met, before the next step starts. */
  readonly done?: readonly ActionDef[];
  readonly triggers?: readonly TriggerDef[];
  readonly fail?: readonly FailRule[];
  /** Timed variant: the mission fails after this many seconds in the step. */
  readonly time?: number;
  readonly timeoutText?: string;
  readonly checkpoint?: CheckpointDef;
  /** Nobody calls the police about what happens in this step (a fight the story asks for). */
  readonly quiet?: boolean;
}

export type StepDef =
  /** Waits for the dialogue started by this step (and anything queued before it). */
  | (StepBase & { readonly kind: 'talk' })
  | (StepBase & { readonly kind: 'wait'; readonly seconds: number })
  /**
   * A cutscene: camera shots with their lines, one after another. The player stands still and
   * cannot be hurt, dialogue still running from before is cut, and holding the skip key jumps to
   * the end (every remaining shot's actions still run).
   */
  | (StepBase & { readonly kind: 'scene'; readonly shots: readonly ShotDef[] })
  /** The player picks one of two options (remembered: the `chose` condition). */
  | (StepBase & {
      readonly kind: 'choice';
      readonly question: string;
      readonly options: readonly [ChoiceOptionDef, ChoiceOptionDef];
      readonly camera: CameraDef;
    })
  /**
   * Reach a place (or an actor). `stop`: come to a halt there. `noHeat`: not with heat. `use`:
   * there, press the interact key (the prompt shows this text: "Take the stairs to the roof").
   */
  | (StepBase & {
      readonly kind: 'goTo';
      readonly place?: string;
      readonly actor?: string;
      readonly radius: number;
      readonly mode?: TravelMode;
      /** It counts only in this vehicle actor (losing it fails the mission). */
      readonly vehicle?: string;
      readonly stop?: boolean;
      readonly noHeat?: boolean;
      readonly heatText?: string;
      readonly use?: string;
    })
  /** Get into a vehicle actor (`any`: any vehicle will do; the actor is a suggestion). */
  | (StepBase & { readonly kind: 'enter'; readonly vehicle: string; readonly any?: boolean })
  /** Get into any vehicle at all (steal one). */
  | (StepBase & { readonly kind: 'steal' })
  | (StepBase & { readonly kind: 'exit' })
  /** Drive a vehicle actor into a place and stop there. */
  | (StepBase & {
      readonly kind: 'deliver';
      readonly vehicle: string;
      readonly place: string;
      readonly radius: number;
      readonly noHeat?: boolean;
      readonly heatText?: string;
    })
  /**
   * Every target (actor ids or groups) dead, surrendered, fled or gone; with `count`, that many
   * of them (vehicles count when wrecked).
   */
  | (StepBase & { readonly kind: 'kill'; readonly targets: readonly string[]; readonly count?: number })
  /**
   * Stop a fleeing vehicle: its engine health at or below `disableAt` (or wrecked, or its driver
   * dead). It escapes (mission failed) if it stays more than `escape.distance` away for
   * `escape.seconds`.
   */
  | (StepBase & {
      readonly kind: 'chase';
      readonly vehicle: string;
      readonly disableAt: number;
      readonly escape: { readonly distance: number; readonly seconds: number; readonly text: string };
    })
  /**
   * A friendly vehicle drives to a place; it must arrive. Fails if it is wrecked, loses its
   * driver, or the player stays more than `maxDistance` away for `graceSeconds`.
   */
  | (StepBase & {
      readonly kind: 'escort';
      readonly vehicle: string;
      readonly place: string;
      readonly radius: number;
      readonly maxDistance: number;
      readonly graceSeconds?: number;
      /** Do not mark the destination (the player only follows). */
      readonly hideDestination?: boolean;
    })
  /**
   * Tail an actor to a place without being seen: closer than `minDistance` for `graceSeconds`
   * (spotted) or farther than `maxDistance` for `graceSeconds` (lost) fails.
   */
  | (StepBase & {
      readonly kind: 'follow';
      readonly target: string;
      readonly place: string;
      readonly radius: number;
      readonly minDistance: number;
      readonly maxDistance: number;
      readonly graceSeconds?: number;
    })
  | (StepBase & { readonly kind: 'survive'; readonly seconds: number })
  | (StepBase & { readonly kind: 'collect'; readonly pickups: readonly string[] })
  /** Lose the heat (done at once when there is none); `place` is a suggestion (a Fresh Coat). */
  | (StepBase & { readonly kind: 'evade'; readonly place?: string })
  /** Done once a condition holds (wait for the crew to get in, for a car to arrive). */
  | (StepBase & { readonly kind: 'until'; readonly when: Condition })
  /**
   * A race through checkpoints (places, in order; `laps` times round when the last one leads back
   * to the first) against AI drivers (vehicle actors with drivers). Done when the player crosses
   * the last checkpoint; the result is the finishing position.
   */
  | (StepBase & {
      readonly kind: 'race';
      readonly checkpoints: readonly string[];
      readonly racers: readonly string[];
      readonly radius: number;
      readonly laps?: number;
      readonly speed: number;
    });

export type StepKind = StepDef['kind'];

// ---- missions --------------------------------------------------------------------------------------

export interface MissionDef {
  readonly id: string;
  readonly title: string;
  /** Story order (1 = first). */
  readonly order: number;
  /** Who hands out the job (story character id). */
  readonly giver: string;
  readonly district: DistrictId;
  /** Place of the start marker. */
  readonly start: string;
  /** Missions that must be passed first. */
  readonly requires: readonly string[];
  /** Dollars paid on passing. */
  readonly reward: number;
  /** One line under the title card. */
  readonly tagline?: string;
  /** Active for the whole mission. */
  readonly fail?: readonly FailRule[];
  readonly steps: readonly StepDef[];
  /**
   * Side activity this job belongs to ('taxi', 'race', …): generated at run time, not part of the
   * story (no start marker, no autosave, no retry).
   */
  readonly job?: string;
}
