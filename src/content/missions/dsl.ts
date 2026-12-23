import type {
  ActionDef,
  ActorDef,
  CameraDef,
  Condition,
  DriveStyle,
  EnemyActorDef,
  HeliActorDef,
  LineDef,
  MarkerKind,
  PersonActorDef,
  PickupActorDef,
  SceneryActorDef,
  SceneryModel,
  ShotDef,
  SoundCue,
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
  readonly frailty?: number;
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
  options: ActorOptions & { readonly safe?: boolean } = {},
): PersonActorDef {
  return { kind: 'person', id, at, character, ...options };
}

interface EnemyOptions extends ActorOptions {
  /** Looks like this story character (a named boss). */
  readonly character?: string;
  /** Health multiplier (default 1). */
  readonly toughness?: number;
  /** Gives up (cannot die) at this fraction of health. */
  readonly yieldAt?: number;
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

export function scenery(
  id: string,
  at: string,
  model: SceneryModel,
  options: ActorOptions & { readonly speed?: number } = {},
): SceneryActorDef {
  return { kind: 'scenery', id, at, model, ...options };
}

export function pickup(id: string, at: string, options: ActorOptions = {}): PickupActorDef {
  return { kind: 'pickup', id, at, ...options };
}

// ---- actions ---------------------------------------------------------------------------------------

export function spawn(...actors: readonly ActorDef[]): ActionDef[] {
  return actors.map((actor) => ({ kind: 'spawn', actor }));
}

export function remove(actor: string): ActionDef {
  return { kind: 'remove', actor };
}

/**
 * [speaker, text], or with 'muffled' for a voice from inside a car trunk ('stranger': nobody knows
 * whose yet).
 */
export type Spoken = readonly [speaker: string, text: string, tone?: 'muffled' | 'stranger'];

const toLine = ([speaker, text, tone]: Spoken): LineDef =>
  tone === undefined ? { speaker, text } : { speaker, text, tone };

/** Dialogue (reading time from the length). */
export function say(...lines: readonly Spoken[]): ActionDef {
  return { kind: 'say', lines: lines.map(toLine) };
}

// ---- cutscenes -------------------------------------------------------------------------------------

interface ShotOptions {
  readonly seconds?: number;
  readonly do?: readonly ActionDef[];
  readonly when?: Condition;
  readonly fade?: ShotDef['fade'];
  readonly mask?: ShotDef['mask'];
}

/** A camera shot with the lines spoken in it. */
export function shot(camera: CameraDef, lines: readonly Spoken[] = [], options: ShotOptions = {}): ShotDef {
  return { camera, lines: lines.map(toLine), ...options };
}

type CloseOptions = Omit<Extract<CameraDef, { kind: 'close' }>, 'kind' | 'who' | 'from'>;
type OverOptions = Omit<Extract<CameraDef, { kind: 'over' }>, 'kind' | 'who' | 'from'>;
type TwoOptions = Omit<Extract<CameraDef, { kind: 'two' }>, 'kind' | 'who' | 'and'>;
type FrameOptions = Pick<CameraDef, 'fov' | 'push'>;
type Offset = readonly [right: number, up: number, forward: number];

/** Someone's face, seen from the side of whoever they talk to. */
export function closeUp(who: string, from: string, options: CloseOptions = {}): CameraDef {
  return { kind: 'close', who, from, ...options };
}

/** Someone, past the shoulder of whoever they talk to. */
export function overShoulder(who: string, from: string, options: OverOptions = {}): CameraDef {
  return { kind: 'over', who, from, ...options };
}

/** Two people from the side. */
export function twoShot(who: string, and: string, options: TwoOptions = {}): CameraDef {
  return { kind: 'two', who, and, ...options };
}

/** A free camera in the frame of a place or an actor: eye and look point as [right, up, forward] metres. */
export function frame(at: string, eye: Offset, look: Offset, options: FrameOptions = {}): CameraDef {
  return { kind: 'frame', at, eye, look, ...options };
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

/** These cars (ids or groups) hunt the player's car. */
export function pursue(speed: number, ...targets: string[]): ActionDef {
  return { kind: 'pursue', targets, speed };
}

interface WalkOptions {
  readonly offset?: readonly [right: number, forward: number];
  readonly speed?: number;
  readonly toward?: string;
}

export function walk(actor: string, to: string, options: WalkOptions = {}): ActionDef {
  return { kind: 'walk', actor, to, ...options };
}

/** Stands someone (or 'player') on a mark at once; hide it behind a cut. */
export function mark(
  actor: string,
  at: string,
  offset: readonly [right: number, forward: number] = [0, 0],
  toward?: string,
): ActionDef {
  return toward === undefined
    ? { kind: 'mark', actor, at, offset }
    : { kind: 'mark', actor, at, offset, toward };
}

export function face(actor: string, toward: string): ActionDef {
  return { kind: 'face', actor, toward };
}

export function sound(cue: SoundCue, at = 'player'): ActionDef {
  return { kind: 'sound', sound: cue, at };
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

export function chose(step: string, option: string): Condition {
  return { kind: 'chose', step, option };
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
