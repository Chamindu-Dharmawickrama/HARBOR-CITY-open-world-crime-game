/** How a statistic is shown. */
export type StatFormat = 'count' | 'metres' | 'speed' | 'money' | 'time' | 'percent';

export interface StatDef {
  readonly id: string;
  readonly label: string;
  readonly format: StatFormat;
  /** Kept as the highest value seen rather than a running total. */
  readonly max?: boolean;
}

/** Every statistic the game keeps (saved with the game, shown on the Stats page). */
export const STATS: readonly StatDef[] = [
  { id: 'missionsPassed', label: 'Story missions passed', format: 'count' },
  { id: 'distanceOnFoot', label: 'Distance on foot', format: 'metres' },
  { id: 'distanceDriven', label: 'Distance driven', format: 'metres' },
  { id: 'topSpeed', label: 'Top speed', format: 'speed', max: true },
  { id: 'vehiclesStolen', label: 'Vehicles stolen', format: 'count' },
  { id: 'vehiclesDestroyed', label: 'Vehicles destroyed', format: 'count' },
  { id: 'shotsFired', label: 'Shots fired', format: 'count' },
  { id: 'shotsHit', label: 'Shots on target', format: 'count' },
  { id: 'accuracy', label: 'Accuracy', format: 'percent' },
  { id: 'kills', label: 'People taken down', format: 'count' },
  { id: 'headshots', label: 'Headshots', format: 'count' },
  { id: 'maxHeat', label: 'Highest heat', format: 'count', max: true },
  { id: 'timesEvaded', label: 'Times the heat lost you', format: 'count' },
  { id: 'arrests', label: 'Times CUFFED', format: 'count' },
  { id: 'deaths', label: 'Times FLATLINED', format: 'count' },
  { id: 'resprays', label: 'Fresh Coat resprays', format: 'count' },
  { id: 'moneyEarned', label: 'Money earned', format: 'money' },
  { id: 'moneySpent', label: 'Money spent', format: 'money' },
  { id: 'pickups', label: 'Pickups collected', format: 'count' },
  { id: 'stashesFound', label: 'Stashes found', format: 'count' },
  { id: 'faresCompleted', label: 'Fares driven', format: 'count' },
  { id: 'parcelsDelivered', label: 'Parcels delivered', format: 'count' },
  { id: 'suspectsStopped', label: 'Suspects stopped (Night Watch)', format: 'count' },
  { id: 'racesWon', label: 'Street races won', format: 'count' },
  { id: 'mayhemCleared', label: 'Mayhem challenges cleared', format: 'count' },
  { id: 'exportsDelivered', label: 'Cars exported', format: 'count' },
  { id: 'playTime', label: 'Time played', format: 'time' },
];

/** Running totals by stat id. Accuracy is derived (shots hit / fired). */
export class StatLedger {
  private readonly values = new Map<string, number>();

  get(id: string): number {
    if (id === 'accuracy') {
      const fired = this.values.get('shotsFired') ?? 0;
      return fired > 0 ? (this.values.get('shotsHit') ?? 0) / fired : 0;
    }
    return this.values.get(id) ?? 0;
  }

  add(id: string, amount = 1): void {
    if (!Number.isFinite(amount) || amount === 0) return;
    this.values.set(id, (this.values.get(id) ?? 0) + amount);
  }

  /** Keeps the highest value (top speed, highest heat). */
  max(id: string, value: number): void {
    if (Number.isFinite(value) && value > (this.values.get(id) ?? 0)) this.values.set(id, value);
  }

  /** Stored values (derived ones are not saved). */
  snapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, v] of this.values) if (v !== 0) out[id] = v;
    return out;
  }

  restore(values: Readonly<Record<string, number>>): void {
    this.values.clear();
    for (const [id, v] of Object.entries(values))
      if (id !== 'accuracy' && Number.isFinite(v)) this.values.set(id, v);
  }
}

/** A statistic as text ("1.2 km", "54%", "$1,250", "2 h 05 min"). */
export function formatStat(format: StatFormat, value: number): string {
  switch (format) {
    case 'count':
      return Math.round(value).toLocaleString('en-US');
    case 'metres':
      return value >= 1000 ? `${(value / 1000).toFixed(1)} km` : `${Math.round(value)} m`;
    case 'speed':
      return `${Math.round(value)} km/h`;
    case 'money':
      return `$${Math.round(value).toLocaleString('en-US')}`;
    case 'percent':
      return `${Math.round(value * 100)}%`;
    case 'time': {
      const minutes = Math.floor(Math.max(0, value) / 60);
      const h = Math.floor(minutes / 60);
      return h > 0 ? `${h} h ${String(minutes % 60).padStart(2, '0')} min` : `${minutes} min`;
    }
  }
}
