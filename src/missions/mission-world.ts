import type { ActorDef, ActorKind, DriveStyle, SoundCue } from './mission-def';

/** A place resolved in the generated city. */
export interface MissionPlace {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Facing (people), street direction (lanes, kerb spots). */
  readonly yaw: number;
}

/** What the runner knows of the player each tick. */
export interface MissionPlayer {
  x: number;
  y: number;
  z: number;
  alive: boolean;
  cuffed: boolean;
  /** Sitting in (driving) any vehicle. */
  inVehicle: boolean;
  /** Actor id of the mission vehicle the player is in (null: none, or not a mission vehicle). */
  vehicle: string | null;
  /** m/s (the vehicle's while driving). */
  speed: number;
  /** Pressed the interact key this tick (only reported while the runner asks for it). */
  used: boolean;
  /** Option picked this tick (0 or 1) while the runner asks for a choice, else −1. */
  chose: number;
  /** The vehicle they are in lies on its side or roof (or is on its way back onto its wheels). */
  overturned: boolean;
}

/** What the runner knows of one actor. */
export interface ActorStatus {
  readonly kind: ActorKind;
  /** In the world now (false while waiting for streamed ground, and after it is gone). */
  present: boolean;
  /** Was in the world and has been removed (cleaned up, despawned). */
  gone: boolean;
  /** Position (the place it waits for while not present yet). */
  x: number;
  y: number;
  z: number;
  /** Facing (0 = +Z). */
  yaw: number;
  /** People: alive; vehicles: not wrecked and not sunk. Pending actors count as alive. */
  alive: boolean;
  /** 0..1: health (people) or engine health (vehicles). */
  health: number;
  speed: number;
  /** Vehicles: who drives it. */
  driver: 'none' | 'npc' | 'player';
  /** Vehicles: the NPC at the wheel is alive (false without one). */
  driverAlive: boolean;
  /** Vehicles: lying on its side or roof. */
  overturned: boolean;
  /** Enemies: gave up or ran far away. */
  surrendered: boolean;
  fled: boolean;
  /** Pickups. */
  collected: boolean;
  /** Enemies: noticed the player at some point (sticky). */
  alerted: boolean;
  /** People: riding as a passenger in the player's vehicle ('player'), a vehicle actor (its id), or not (''). */
  aboard: string;
  /** Helicopters: landed at their place. */
  landed: boolean;
}

export interface DriveOrder {
  readonly to: MissionPlace;
  readonly speed: number;
  readonly style: DriveStyle;
  /** Boats: waypoints across the water before `to` (empty on roads). */
  readonly via: readonly MissionPlace[];
}

/** A short walk: a spot in the world (already offset) and whom to face there ('' nobody). */
export interface WalkOrder {
  readonly x: number;
  readonly z: number;
  /** Facing of the place or car the mark belongs to: a car on its mark points this way. */
  readonly yaw: number;
  readonly speed: number;
  readonly toward: string;
}

/**
 * The game as seen by the mission runner: queries and actions on actors (by mission actor id),
 * the player and the police. The game implements it with real vehicles, NPCs and fighters
 * (`MissionStage`); tests implement it with a script.
 */
export interface MissionWorld {
  player(): MissionPlayer;
  /** Current heat level (0..6). */
  heat(): number;
  place(id: string): MissionPlace | undefined;
  /** Null for actors that were never spawned in this attempt. */
  actor(id: string): ActorStatus | null;

  /** Puts an actor in the world (it may wait for streamed ground before it appears). */
  spawn(def: ActorDef, place: MissionPlace): void;
  remove(id: string): void;
  drive(vehicle: string, order: DriveOrder): void;
  stop(vehicle: string): void;
  bail(vehicle: string): void;
  /** The vehicle's driver hunts the player's car, up to `speed` m/s, until `stop`. */
  pursue(vehicle: string, speed: number): void;
  walk(actor: string, order: WalkOrder): void;
  /** Stands a person or 'player' at a spot at once (speed unused). */
  mark(who: string, order: WalkOrder): void;
  /** Someone ('player' or an actor) turns to face someone. */
  face(who: string, toward: string): void;
  /** Plays a story sound at 'player', an actor or a place. */
  sound(cue: SoundCue, at: string): void;
  /** Everything the mission put near the player is in place: a cutscene may start. */
  settled(): boolean;
  attack(actors: readonly string[]): void;
  give(weapon: string, ammo: number): void;
  help(text: string, seconds: number): void;
  raiseHeat(level: number): void;
  /** Teleports the player (on foot) to a place, or seats them in a vehicle actor once it exists. */
  placePlayer(place: MissionPlace, vehicle: string | null): void;
  /** Moves the player on foot to a place (stairs, a lift); health stays as it is. */
  teleport(place: MissionPlace): void;
  /** A person actor walks to a vehicle (null: the player's) and rides in it as a passenger. */
  board(actor: string, vehicle: string | null): void;
  /** A passenger gets out beside the vehicle. */
  alight(actor: string): void;
  /**
   * A passenger who climbed out of an overturned vehicle and is not back in yet (their actor id; ''
   * nobody): the drive goes on when everyone is aboard again.
   */
  leftBehind(): string;
  setClock(hours: number): void;
  /** A short note on the screen (a bonus, a lap time). */
  notify(text: string): void;
  /** Clears the heat (a retry starts clean). */
  clearHeat(): void;
  pay(amount: number): void;
  /** The mission failed: AI drivers stop where they are (actors stay until a retry or abandon). */
  halt(): void;
  /** Removes every actor (retry, restart); a player sitting in a mission vehicle gets out first. */
  clear(): void;
  /** The mission is over: actors stay as ordinary world things (drivers stop, people walk off). */
  release(): void;
}
