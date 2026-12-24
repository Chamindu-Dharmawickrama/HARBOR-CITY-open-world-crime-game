import type { NpcCharacter } from '../../characters/npc/npc-character';
import { personalSeed } from '../../characters/anim/motion-style';
import { Rng } from '../../core/rng';
import { Memory } from '../senses/memory';
import type { Observer } from '../senses/senses';
import { Mind } from './mind/mind';
import { characterFor } from './mind/character';
import type { PoiKind } from './sidewalk-nav';
import type { Shelter } from './shelter';
import type { StandingCar } from './standing-cars';

export type ArchetypeId = 'commuter' | 'shopper' | 'jogger' | 'dockWorker' | 'nightCrowd';

/** How a kind of pedestrian behaves (content data). */
export interface Archetype {
  id: ArchetypeId;
  /** Walking (or running) speed range, m/s. */
  speed: readonly [number, number];
  /** Where they go. */
  destinations: readonly PoiKind[];
  /** Seconds spent at a destination. */
  dwell: readonly [number, number];
  /** Chance of walking with a companion. */
  group: number;
}

/**
 * What the body does: on the way (`route`: about to choose one), waiting at a kerb, staying at a place, busy with something
 * they noticed (`react`), running away, crouching in fear, jumping out of the way, lying on the ground.
 */
export type PedState = 'walk' | 'wait' | 'dwell' | 'react' | 'flee' | 'cower' | 'evade' | 'down' | 'route';

/** One pedestrian of the crowd. */
export class Pedestrian implements Observer {
  /** What they have seen and heard. */
  readonly memory = new Memory();
  /** What they are like, and what they make of it. */
  readonly mind: Mind;
  /** Seconds until they think again. */
  thinkIn: number;
  /** After a jump out of the way they run on (or go on their way). */
  fleesOn = false;
  path: number[] = [];
  /** Current link: path[index] → path[index + 1], metres along it. */
  index = 0;
  along = 0;
  /** Lateral offset from the sidewalk centre line (+ = right of travel), and where it eases to. */
  side = 0;
  sideTarget = 0;
  /** How far beside the centre line they really walk: `side`, moved aside where furniture stands. */
  line = 0;
  /** Archetype walking speed (m/s), and the speed actually walked (accelerations are limited). */
  speed: number;
  curSpeed = 0;
  state: PedState = 'route';
  timer = 0;
  /** Crosswalk being crossed (−1) and whether it was started on a walk signal. */
  crossing = -1;
  readonly pos = { x: 0, y: 0, z: 0 };
  yaw = 0;
  vx = 0;
  vz = 0;
  leader: Pedestrian | null = null;
  /** Whoever they came with, also when they no longer walk side by side. */
  companion: Pedestrian | null = null;
  readonly threat = { x: 0, z: 0 };
  /** Where they could hide from it, and when they looked for that. */
  shelter: Shelter | null = null;
  shelterSince = -Infinity;
  /** They run to a corner to hide behind it. */
  hides = false;
  /** On the phone to the police about a crime at this place, until then (simulated s). */
  readonly reporting = { x: 0, z: 0, until: -Infinity };
  readonly evadeDir = { x: 0, z: 0 };
  /** Height of the sidewalk line under them, and the probed ground relative to it (smoothed). */
  navY = 0;
  groundOffset = 0;
  groundTarget = 0;
  /**
   * Direction the lateral offset is measured from: it turns with the path over a short radius, so a
   * bend in the path never throws the body sideways. Unset until the first link.
   */
  offX = 0;
  offZ = 1;
  offSet = false;
  /** Share of the lateral offset used (narrower on crosswalks). */
  sideScale = 1;
  /** How far the body lags behind the path point it follows (> REJOIN_GAP: the path waits). */
  railGap = 0;
  rejoining = false;
  /** Where the body was heading for on the last tick (its place on the path). */
  readonly goal = { x: 0, z: 0 };
  /** The standing vehicle next to them, and whether they are walking round it. */
  car: StandingCar | null = null;
  detour = false;
  /** Which way they last got round something they ran into off their path (1 left, −1 right). */
  turnsTo = 1;
  /** Near the end of a link, where the furniture of the next one stands. */
  atNode = false;
  /** Something stopped them on the last tick. */
  blocked = false;
  /** The current link was checked on stepping onto it (kerbs). */
  entered = false;
  /** Bumped on every new route; a companion compares it with the route it copied. */
  routeId = 0;
  leaderRoute = -1;
  slot: number;
  private readonly rayPhase: number;

  constructor(
    readonly npc: NpcCharacter,
    readonly archetype: Archetype,
    readonly rng: Rng,
    slot: number,
  ) {
    this.speed = rng.range(archetype.speed[0], archetype.speed[1]);
    this.slot = slot;
    this.side = rng.range(-0.6, 0.6);
    this.sideTarget = this.side;
    this.line = this.side;
    this.rayPhase = slot & 1;
    const character = characterFor(npc.appearance);
    this.mind = new Mind(character, this.memory, new Rng(`mind:${personalSeed(npc.appearance)}`));
    this.thinkIn = (slot % 12) / 60;
  }

  get alertness(): number {
    return this.mind.character.traits.alert;
  }

  get self(): number {
    return this.npc.entity;
  }

  get gaze(): number {
    return this.npc.gaze;
  }

  get awake(): boolean {
    return this.npc.driven && !this.npc.knockedDown;
  }

  /** Every other tick (alternating between pedestrians) the ground is probed. */
  probeThisTick(tick: number): boolean {
    return ((tick + this.rayPhase) & 1) === 0;
  }
}
