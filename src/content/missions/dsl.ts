import type {
  ActionDef,
  Condition,
  DriveStyle,
  EnemyActorDef,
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

export function enemy(id: string, at: string, type: string, options: ActorOptions = {}): EnemyActorDef {
  return { kind: 'enemy', id, at, enemy: type, ...options };
}

export function pickup(id: string, at: string, options: ActorOptions = {}): PickupActorDef {
  return { kind: 'pickup', id, at, ...options };
}

// ---- actions ---------------------------------------------------------------------------------------

export function spawn(
  ...actors: readonly (VehicleActorDef | PersonActorDef | EnemyActorDef | PickupActorDef)[]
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

export function drive(vehicleId: string, to: string, speed: number, style: DriveStyle = 'calm'): ActionDef {
  return { kind: 'drive', vehicle: vehicleId, to, speed, style };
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
