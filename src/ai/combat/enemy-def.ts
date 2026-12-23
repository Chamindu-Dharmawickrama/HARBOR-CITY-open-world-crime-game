/** A kind of hostile fighter (definitions live in src/content/enemies.ts). */
export interface EnemyDef {
  readonly id: string;
  readonly name: string;
  readonly health: number;
  readonly armor: number;
  /** Weapon id carried, and grenades (thrown before rushing a hidden target). */
  readonly weapon: string;
  readonly grenades: number;
  /** Aim error at 0 m, degrees (grows with distance and movement). */
  readonly accuracy: number;
  /** Seconds from deciding to shoot to the first shot (aim settling). */
  readonly reaction: number;
  /** Damage dealt per hit is scaled by this (difficulty). */
  readonly damageScale: number;
  /** false: its blows never knock anyone off their feet (fighters for new players). */
  readonly knocksDown?: false;
  /** Hand to hand: waits this long between blows (s, from..to), so there is time to hit back. */
  readonly strikeGap?: readonly [number, number];
  /** Starting / calm morale (0..1), and whether it gives up instead of running when broken. */
  readonly morale: number;
  readonly surrenders: boolean;
  /** Prefers closing in (shotguns, melee) over holding cover. */
  readonly aggressive: boolean;
  /** Fights hand to hand only. */
  readonly melee: boolean;
  /** Preferred fighting distance (m). */
  readonly range: number;
  /** Colours of the outfit (top, bottom) so squads read as a gang. */
  readonly top: number;
  readonly bottom: number;
}
