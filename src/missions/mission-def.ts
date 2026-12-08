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
 * (falls back to a lane), or the ground at a raw point.
 */
export type PlaceKind = 'sidewalk' | 'lane' | 'curb' | 'point';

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
}

export interface PersonActorDef extends ActorBase {
  readonly kind: 'person';
  /** Story character id (their look comes from the character catalogue). */
  readonly character: string;
}

export interface EnemyActorDef extends ActorBase {
  readonly kind: 'enemy';
  /** Fighter type id (content/enemies.ts). */
  readonly enemy: string;
}

export interface PickupActorDef extends ActorBase {
  readonly kind: 'pickup';
}

export type ActorDef = VehicleActorDef | PersonActorDef | EnemyActorDef | PickupActorDef;
export type ActorKind = ActorDef['kind'];

// ---- dialogue ------------------------------------------------------------------------------------

export interface LineDef {
  /** Story character id. */
  readonly speaker: string;
  readonly text: string;
  /** Seconds on screen (default: from the text length). */
  readonly seconds?: number;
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
  /** An AI driver takes the vehicle to a place along the roads (and stops there). */
  | {
      readonly kind: 'drive';
      readonly vehicle: string;
      readonly to: string;
      readonly speed: number;
      readonly style?: DriveStyle;
    }
  | { readonly kind: 'stop'; readonly vehicle: string }
  /** The driver gets out and runs. */
  | { readonly kind: 'bail'; readonly vehicle: string }
  /** Enemies (actor ids or groups) learn where the player is and attack. */
  | { readonly kind: 'attack'; readonly targets: readonly string[] }
  | { readonly kind: 'give'; readonly weapon: string; readonly ammo: number }
  /** A tutorial / hint box; `{action}` tokens become the bound key ("{interact}" → "F"). */
  | { readonly kind: 'help'; readonly text: string; readonly seconds?: number }
  /** Raises the heat to at least this level. */
  | { readonly kind: 'heat'; readonly level: number };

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
}

export type StepDef =
  /** Waits for the dialogue started by this step (and anything queued before it). */
  | (StepBase & { readonly kind: 'talk' })
  | (StepBase & { readonly kind: 'wait'; readonly seconds: number })
  /** Reach a place (or an actor). `stop`: come to a halt there. `noHeat`: not with heat. */
  | (StepBase & {
      readonly kind: 'goTo';
      readonly place?: string;
      readonly actor?: string;
      readonly radius: number;
      readonly mode?: TravelMode;
      readonly stop?: boolean;
      readonly noHeat?: boolean;
      readonly heatText?: string;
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
  /** Every target (actor ids or groups) dead, surrendered, fled or gone. */
  | (StepBase & { readonly kind: 'kill'; readonly targets: readonly string[] })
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
  /** Lose the heat (done at once when there is none). */
  | (StepBase & { readonly kind: 'evade' });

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
}
