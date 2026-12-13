import type { DistrictId } from '../../world/gen/types';
import type { ActorDef, MissionDef } from '../mission-def';

/** A Mayhem challenge: take down a gang crew, or wreck their cars, against the clock. */
export interface MayhemDef {
  readonly id: string;
  readonly name: string;
  readonly district: DistrictId;
  /** Marker near this point: a sidewalk for crews, a street lane for cars. */
  readonly near: { readonly x: number; readonly z: number };
  readonly kind: 'crew' | 'cars';
  readonly count: number;
  /** Seconds. */
  readonly time: number;
}

export const MAYHEM = {
  /** Medals by share of the time left at the end: bronze (any), silver, gold. */
  silver: 0.25,
  gold: 0.5,
  /** Prize by medal (none, bronze, silver, gold). */
  prizes: [0, 400, 800, 1500],
  /** What the challenge hands out. */
  crewWeapon: { id: 'smg', ammo: 300 },
  carsWeapon: { id: 'grenade', ammo: 10 },
  crewTypes: ['brawler', 'gunman', 'runner', 'gunman'],
  carModels: ['brisa', 'meridian', 'brakker', 'haul'],
  gangColour: 0x5b2a86,
  /** Crew spread along the sidewalk (m, each way) and their distance into the road. */
  crewSpread: 16,
  crewRoad: 7,
  /** Car spacing along the lane (m). */
  carSpacing: 12,
} as const;

export type Medal = 0 | 1 | 2 | 3;

export const MEDAL_NAMES: readonly string[] = ['none', 'bronze', 'silver', 'gold'];

/** Medal for finishing with `timeLeft` of `limit` seconds (0 if not finished). */
export function mayhemMedal(finished: boolean, timeLeft: number, limit: number): Medal {
  if (!finished) return 0;
  const share = limit > 0 ? timeLeft / limit : 0;
  return share >= MAYHEM.gold ? 3 : share >= MAYHEM.silver ? 2 : 1;
}

/** Actor positions (right, forward) around the marker. */
export function mayhemOffsets(def: MayhemDef): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [];
  const n = def.count;
  for (let i = 0; i < n; i++) {
    if (def.kind === 'crew') {
      const t = n > 1 ? i / (n - 1) : 0.5;
      out.push([-MAYHEM.crewSpread + 2 * MAYHEM.crewSpread * t, i % 2 === 0 ? 0.8 : MAYHEM.crewRoad]);
    } else out.push([0, (i - (n - 1) / 2) * MAYHEM.carSpacing]);
  }
  return out;
}

/** The challenge as a job (`place` is the marker's place id). */
export function mayhemJob(def: MayhemDef, place: string): MissionDef {
  const offsets = mayhemOffsets(def);
  const actors: ActorDef[] = offsets.map((offset, i) =>
    def.kind === 'crew'
      ? {
          kind: 'enemy',
          id: `gang${i}`,
          at: place,
          enemy: MAYHEM.crewTypes[i % MAYHEM.crewTypes.length],
          offset,
          facing: offset[0] > 0 ? Math.PI / 2 : -Math.PI / 2,
          group: 'gang',
          marker: 'target',
        }
      : {
          kind: 'vehicle',
          id: `gang${i}`,
          at: place,
          model: MAYHEM.carModels[i % MAYHEM.carModels.length],
          offset,
          colour: MAYHEM.gangColour,
          group: 'gang',
          marker: 'target',
          label: 'a gang car',
        },
  );
  const weapon = def.kind === 'crew' ? MAYHEM.crewWeapon : MAYHEM.carsWeapon;
  return {
    id: `mayhem-${def.id}`,
    title: `Mayhem: ${def.name}`,
    order: 0,
    giver: 'cass',
    district: def.district,
    start: place,
    requires: [],
    reward: 0,
    job: 'mayhem',
    steps: [
      {
        kind: 'kill',
        id: 'mayhem',
        text:
          def.kind === 'crew' ? `Take down the crew (${def.count})` : `Wreck the gang cars (${def.count})`,
        targets: ['gang'],
        count: def.count,
        time: def.time,
        timeoutText: 'Out of time.',
        start: [
          ...actors.map((actor): { kind: 'spawn'; actor: ActorDef } => ({ kind: 'spawn', actor })),
          { kind: 'give', weapon: weapon.id, ammo: weapon.ammo },
          ...(def.kind === 'crew' ? [{ kind: 'attack' as const, targets: ['gang'] }] : []),
        ],
      },
    ],
  };
}
