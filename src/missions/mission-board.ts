import type { MissionDef } from './mission-def';
import type { MissionPlace } from './mission-world';

export const BOARD = {
  /** Start marker radius on foot / in a vehicle (m). */
  radius: 2.1,
  vehicleRadius: 4,
  /** Vertical tolerance (m). */
  height: 3,
  /** In a vehicle the player must have (nearly) stopped (m/s). */
  stopSpeed: 3,
} as const;

/** One available mission and where its marker stands. */
export interface StartMarker {
  readonly mission: MissionDef;
  readonly place: MissionPlace;
}

export interface BoardPlayer {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly inVehicle: boolean;
  readonly speed: number;
}

/** What the board decided this tick: a mission to start, or a prompt for the marker the player is in. */
export interface BoardResult {
  start: MissionDef | null;
  prompt: string;
}

/**
 * Story progress and start markers. A mission is available once every mission it requires has
 * been passed (and all its places exist in this city). Walking into its marker starts it; with
 * heat, or driving through, it only says why not. A marker fires again only after the player has
 * left it (no restart loops when standing in it after a pass or an abandon).
 */
export class MissionBoard {
  readonly passed = new Set<string>();
  private readonly armed = new Map<string, boolean>();
  private readonly markers: StartMarker[] = [];
  private readonly result: BoardResult = { start: null, prompt: '' };

  constructor(
    readonly missions: readonly MissionDef[],
    private readonly place: (id: string) => MissionPlace | undefined,
    /** Missions that cannot run in this city (a place did not resolve). */
    readonly broken: ReadonlySet<string> = new Set(),
  ) {
    this.refresh();
  }

  /** Available missions with their start places, in story order. */
  get available(): readonly StartMarker[] {
    return this.markers;
  }

  pass(id: string): void {
    this.passed.add(id);
    this.refresh();
    this.disarm();
  }

  /** Debug: marks missions passed (all, or one and everything it requires). */
  unlock(id: string | null): void {
    if (id === null) for (const m of this.missions) this.passed.add(m.id);
    else {
      const stack = [id];
      while (stack.length > 0) {
        const next = stack.pop();
        const m = this.missions.find((d) => d.id === next);
        if (!m) continue;
        for (const r of m.requires) {
          this.passed.add(r);
          stack.push(r);
        }
      }
    }
    this.refresh();
  }

  /** Story progress from a saved game: exactly these missions passed (unknown ids are ignored). */
  restore(passed: Iterable<string>): void {
    this.passed.clear();
    for (const id of passed) if (this.missions.some((m) => m.id === id)) this.passed.add(id);
    this.armed.clear();
    this.refresh();
  }

  /** Every marker waits for the player to step out of it before it can fire again. */
  disarm(): void {
    for (const m of this.markers) this.armed.set(m.mission.id, false);
  }

  /** One tick while no mission runs. */
  step(p: BoardPlayer, heat: number): BoardResult {
    const r = this.result;
    r.start = null;
    r.prompt = '';
    for (const m of this.markers) {
      const id = m.mission.id;
      const radius = p.inVehicle ? BOARD.vehicleRadius : BOARD.radius;
      const inside =
        Math.abs(p.y - m.place.y) < BOARD.height &&
        (p.x - m.place.x) ** 2 + (p.z - m.place.z) ** 2 < radius * radius;
      if (!inside) {
        this.armed.set(id, true);
        continue;
      }
      if (!this.armed.get(id)) continue;
      if (heat > 0) {
        r.prompt = `Lose the heat to start “${m.mission.title}”`;
        continue;
      }
      if (p.inVehicle && p.speed > BOARD.stopSpeed) {
        r.prompt = `Stop to start “${m.mission.title}”`;
        continue;
      }
      this.armed.set(id, false);
      r.start = m.mission;
      return r;
    }
    return r;
  }

  private refresh(): void {
    this.markers.length = 0;
    const ordered = [...this.missions].sort((a, b) => a.order - b.order);
    for (const m of ordered) {
      if (this.passed.has(m.id) || this.broken.has(m.id)) continue;
      if (!m.requires.every((r) => this.passed.has(r))) continue;
      const place = this.place(m.start);
      if (!place) continue;
      this.markers.push({ mission: m, place });
      // A new marker counts as entered only after the player is seen outside it.
      if (!this.armed.has(m.id)) this.armed.set(m.id, false);
    }
  }
}
