/** When officers may shoot (rules of engagement for one heat level). */
export type Engagement = 'arrest' | 'armed' | 'lethal';

/** The police response at one heat level (content/police.ts holds the table). */
export interface PoliceResponse {
  /** Officers on foot sent toward the player (deployed crews come on top). */
  footCops: number;
  /** Patrol / pursuit cruisers. */
  cruisers: number;
  /** Cruisers ram, PIT and box the player's vehicle (otherwise they follow and stop next to it). */
  pursuit: boolean;
  /** Roadblocks on the player's predicted route, and whether they put spike strips down. */
  roadblocks: number;
  spikes: boolean;
  swatVans: number;
  helicopters: number;
  /** A marksman shoots from the helicopter. */
  sniper: boolean;
  armoredTrucks: number;
  /**
   * 'arrest': officers close in and cuff, never shoot unless attacked; 'armed': they shoot when the
   * player holds a firearm or has hurt an officer; 'lethal': they shoot on sight.
   */
  engagement: Engagement;
}

export const NO_RESPONSE: PoliceResponse = {
  footCops: 0,
  cruisers: 0,
  pursuit: false,
  roadblocks: 0,
  spikes: false,
  swatVans: 0,
  helicopters: 0,
  sniper: false,
  armoredTrucks: 0,
  engagement: 'arrest',
};

/**
 * The response for a level, scaled for the quality preset (`scale` < 1 on Low): ground counts shrink
 * but every unit type the level lists keeps at least one; helicopters are never scaled.
 */
export function responseFor(table: readonly PoliceResponse[], level: number, scale = 1): PoliceResponse {
  const base = table[Math.max(0, Math.min(table.length - 1, Math.round(level)))] ?? NO_RESPONSE;
  const s = (n: number): number => (n <= 0 ? 0 : Math.max(1, Math.round(n * scale)));
  return {
    ...base,
    footCops: s(base.footCops),
    cruisers: s(base.cruisers),
    roadblocks: s(base.roadblocks),
    swatVans: s(base.swatVans),
    // Air units are not scaled down: each level's extra helicopter stays (they are cheap).
    helicopters: base.helicopters,
    armoredTrucks: s(base.armoredTrucks),
  };
}

/** Whether officers fire at the player right now. */
export function officersShoot(
  engagement: Engagement,
  playerArmed: boolean,
  attackedOfficers: boolean,
  playerInVehicle: boolean,
): boolean {
  if (attackedOfficers) return true;
  switch (engagement) {
    case 'arrest':
      return false;
    case 'armed':
      return playerArmed && !playerInVehicle;
    case 'lethal':
      return true;
  }
}
