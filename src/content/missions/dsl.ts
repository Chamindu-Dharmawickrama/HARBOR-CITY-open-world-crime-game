import type {
  ActionDef,
  Condition,
  DriveStyle,
  EnemyActorDef,
  HeliActorDef,
  LineDef,
  MarkerKind,
  PersonActorDef,
  PickupActorDef,
  VehicleActorDef,
} from '../../missions/mission-def';

/**
 * Small builders that keep mission files readable. They only shape plain data (missions stay
 * JSON-serialisable); `validateMission` checks every id they name.
 */

interface ActorOptions {
  readonly offset?: readonly [right: number, forward: number];
  readonly facing?: number;
  readonly label?: string;
  readonly marker?: MarkerKind;
  readonly group?: string;
}

interface VehicleOptions extends ActorOptions {
  readonly colour?: number;
  readonly locked?: boolean;
  readonly engineOn?: boolean;
  readonly driver?: string;
  readonly health?: number;
}

// ---- actors ----------------------------------------------------------------------------------------

export function vehicle(
  id: string,
  at: string,
  model: string,
  options: VehicleOptions = {},
): VehicleActorDef {
  return { kind: 'vehicle', id, at, model, ...options };
}

export function person(
  id: string,
  at: string,
  character: string,
  options: ActorOptions = {},
): PersonActorDef {
  return { kind: 'person', id, at, character, ...options };
}

interface EnemyOptions extends ActorOptions {
  /** Looks like this story character (a named boss). */
  readonly character?: string;
  /** Health multiplier (default 1). */
  readonly toughness?: number;
}

export function enemy(id: string, at: string, type: string, options: EnemyOptions = {}): EnemyActorDef {
  return { kind: 'enemy', id, at, enemy: type, ...options };
}

export function heli(
  id: string,
  at: string,
  options: ActorOptions & { readonly colour?: number } = {},
): HeliActorDef {
  return { kind: 'heli', id, at, ...options };
}

export function pickup(id: string, at: string, options: ActorOptions = {}): PickupActorDef {
  return { kind: 'pickup', id, at, ...options };
}

// ---- actions ---------------------------------------------------------------------------------------

export function spawn(
  ...actors: readonly (VehicleActorDef | PersonActorDef | EnemyActorDef | PickupActorDef | HeliActorDef)[]
): ActionDef[] {
  return actors.map((actor) => ({ kind: 'spawn', actor }));
}

export function remove(actor: string): ActionDef {
  return { kind: 'remove', actor };
}

/** Dialogue: [speaker, text] pairs (reading time from the length). */
export function say(...lines: readonly (readonly [speaker: string, text: string])[]): ActionDef {
  return { kind: 'say', lines: lines.map(([speaker, text]): LineDef => ({ speaker, text })) };
}

export function drive(
  vehicleId: string,
  to: string,
  speed: number,
  style: DriveStyle = 'calm',
  via?: readonly string[],
): ActionDef {
  return via
    ? { kind: 'drive', vehicle: vehicleId, to, speed, style, via }
    : { kind: 'drive', vehicle: vehicleId, to, speed, style };
}

export function stop(vehicleId: string): ActionDef {
  return { kind: 'stop', vehicle: vehicleId };
}

export function bail(vehicleId: string): ActionDef {
  return { kind: 'bail', vehicle: vehicleId };
}

export function attack(...targets: string[]): ActionDef {
  return { kind: 'attack', targets };
}

export function give(weapon: string, ammo: number): ActionDef {
  return { kind: 'give', weapon, ammo };
}

export function heat(level: number): ActionDef {
  return { kind: 'heat', level };
}

/** Stairs or a lift: the player appears at `place`; giving up up there puts them at `back`. */
export function teleport(place: string, back?: string): ActionDef {
  return back === undefined ? { kind: 'teleport', place } : { kind: 'teleport', place, back };
}

/** A person gets in the player's vehicle (or the given vehicle actor). */
export function board(actor: string, vehicleId?: string): ActionDef {
  return vehicleId === undefined ? { kind: 'board', actor } : { kind: 'board', actor, vehicle: vehicleId };
}

export function alight(actor: string): ActionDef {
  return { kind: 'alight', actor };
}

export function clock(hours: number): ActionDef {
  return { kind: 'clock', hours };
}

export function bonus(amount: number, text: string): ActionDef {
  return { kind: 'bonus', amount, text };
}

/** A hint box; `{action}` tokens show the bound key. */
export function help(text: string, seconds = 7): ActionDef {
  return { kind: 'help', text, seconds };
}

// ---- conditions ------------------------------------------------------------------------------------

export function nearPlace(who: string, place: string, radius: number): Condition {
  return { kind: 'near', who, place, radius };
}

export function nearActor(who: string, actor: string, radius: number): Condition {
  return { kind: 'near', who, actor, radius };
}

export function farFrom(who: string, actor: string, distance: number): Condition {
  return { kind: 'far', who, actor, distance };
}

export function dead(actor: string): Condition {
  return { kind: 'dead', actor };
}

export function cleared(...targets: string[]): Condition {
  return { kind: 'cleared', targets };
}

export function alerted(...targets: string[]): Condition {
  return { kind: 'alerted', targets };
}

export function aboard(actor: string, vehicleId?: string): Condition {
  return vehicleId === undefined ? { kind: 'aboard', actor } : { kind: 'aboard', actor, vehicle: vehicleId };
}

export function after(seconds: number): Condition {
  return { kind: 'after', seconds };
}

export function inVehicle(vehicleId?: string): Condition {
  return vehicleId === undefined ? { kind: 'inVehicle' } : { kind: 'inVehicle', vehicle: vehicleId };
}

export function heatAtLeast(min: number): Condition {
  return { kind: 'heat', min };
}

export function all(...of: Condition[]): Condition {
  return { kind: 'all', of };
}

export function any(...of: Condition[]): Condition {
  return { kind: 'any', of };
}

export function not(of: Condition): Condition {
  return { kind: 'not', of };
}
