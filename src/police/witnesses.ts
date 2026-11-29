import { noticeRate, type SightSample } from '../ai/combat/perception';
import { wrapAngle } from '../core/math';
import type { Rng } from '../core/rng';
import type { CrimeDef } from './crime-def';

export type WitnessKind = 'civilian' | 'police' | 'camera';

export const WITNESS = {
  /** Observers are looked for within this radius of the crime (m). */
  radius: 60,
  /** Awareness rate (perception.noticeRate, per second) at which a crime counts as seen. */
  minRate: 0.12,
  /** Police are trained observers; cameras never blink. */
  policeFactor: 1.6,
  cameraFactor: 1.3,
  /** A civilian's call: fixed part + time to take it in (1/rate, capped) + a random part (s). */
  callBase: 3.2,
  callNotice: 0.6,
  callNoticeMax: 3,
  callJitter: 1.6,
  /** Camera footage reaches the police after this long (s). */
  cameraDelay: 1.5,
  /** Calls in progress at once (more witnesses just add nothing). */
  maxPending: 8,
} as const;

/** Someone (or something) that can see a crime. */
export interface Observer {
  id: number;
  kind: WitnessKind;
  /** Eye position. */
  x: number;
  y: number;
  z: number;
  /** Facing (rad, 0 = +Z) and half field of view (π = all around). */
  yaw: number;
  fov: number;
}

export function emptyObserver(): Observer {
  return { id: -1, kind: 'civilian', x: 0, y: 0, z: 0, yaw: 0, fov: Math.PI };
}

/** World access for witness checks (implemented by the composition root). */
export interface WitnessWorld {
  /** Fills `out` (reusing its objects) with observers within `radius`; returns the count. */
  observers(x: number, z: number, radius: number, out: Observer[]): number;
  lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  /** 0 (night) .. 1 (day). */
  light(): number;
  /** The observer can still make the call (alive, on its feet). */
  able(id: number, kind: WitnessKind): boolean;
}

/** One crime as it happened. */
export interface CrimeEvent {
  /** Increasing instance number (reports of the same crime count once). */
  serial: number;
  crime: CrimeDef;
  /** The culprit's chest, how it moved, and who was hurt (not a witness). */
  x: number;
  y: number;
  z: number;
  crouched: boolean;
  speed: number;
  victim: number;
}

export interface PendingReport {
  event: CrimeEvent;
  witness: number;
  kind: WitnessKind;
  timer: number;
}

export interface WitnessResult {
  police: boolean;
  /** Calls started (civilians) and camera reports queued. */
  calls: number;
  cameras: number;
}

const sample: SightSample = {
  lineOfSight: true,
  distance: 0,
  angle: 0,
  crouched: false,
  speed: 0,
  light: 1,
};

/**
 * Who saw a crime: police see it at once (heat now, they know where the player is), cameras
 * report after a moment, civilians call it in after a delay — unless they are stopped first
 * (killed or knocked down). Nobody who saw it means no heat.
 */
export class Witnesses {
  readonly pending: PendingReport[] = [];
  readonly totals = { checked: 0, police: 0, calls: 0, reports: 0, stopped: 0, unseen: 0 };
  private readonly scratch: Observer[] = [];

  constructor(private readonly world: WitnessWorld) {
    for (let i = 0; i < 64; i++) this.scratch.push(emptyObserver());
  }

  /** How readily `o` notices a crime at distance `d` (0 = it does not). */
  rateFor(o: Observer, e: CrimeEvent, light: number): number {
    const dx = e.x - o.x;
    const dz = e.z - o.z;
    const d = Math.hypot(dx, e.y - o.y, dz);
    const off = Math.abs(wrapAngle(Math.atan2(dx, dz) - o.yaw));
    // Cameras see only inside their cone; people turn toward loud crimes, and quiet ones must
    // happen within their (peripheral) view.
    if (o.kind === 'camera' && off > o.fov) return 0;
    if (o.kind !== 'camera' && !e.crime.loud && off > o.fov) return 0;
    sample.lineOfSight = true;
    sample.distance = d;
    sample.angle = o.kind === 'camera' || e.crime.loud || o.fov >= Math.PI ? 0 : off;
    sample.crouched = e.crouched;
    sample.speed = e.speed;
    sample.light = light;
    const factor =
      o.kind === 'police' ? WITNESS.policeFactor : o.kind === 'camera' ? WITNESS.cameraFactor : 1;
    return noticeRate(sample) * factor;
  }

  /** Checks a fresh crime against everyone around it. */
  check(e: CrimeEvent, rng: Rng): WitnessResult {
    const out: WitnessResult = { police: false, calls: 0, cameras: 0 };
    this.totals.checked++;
    const n = this.world.observers(e.x, e.z, WITNESS.radius, this.scratch);
    const light = this.world.light();
    for (let i = 0; i < n; i++) {
      const o = this.scratch[i];
      if (e.victim >= 0 && o.id === e.victim) continue;
      if (o.kind === 'police' && out.police) continue;
      const rate = this.rateFor(o, e, light);
      if (rate < WITNESS.minRate) continue;
      if (!this.world.lineOfSight(o.x, o.y, o.z, e.x, e.y, e.z)) continue;
      if (o.kind === 'police') {
        out.police = true;
        continue;
      }
      if (this.pending.length >= WITNESS.maxPending || this.calling(e.serial, o.id)) continue;
      const timer =
        o.kind === 'camera'
          ? WITNESS.cameraDelay
          : WITNESS.callBase +
            Math.min(WITNESS.callNoticeMax, WITNESS.callNotice / rate) +
            rng.range(0, WITNESS.callJitter);
      this.pending.push({ event: e, witness: o.id, kind: o.kind, timer });
      if (o.kind === 'camera') out.cameras++;
      else out.calls++;
    }
    if (out.police) {
      this.totals.police++;
      // The police saw it themselves: pending calls about it are moot.
      this.drop(e.serial);
    }
    this.totals.calls += out.calls;
    if (!out.police && out.calls === 0 && out.cameras === 0) this.totals.unseen++;
    return out;
  }

  /**
   * Advances the calls. `report` is called once per crime (the first call to get through);
   * `stopped` when a witness was silenced before finishing.
   */
  step(
    dt: number,
    report: (e: CrimeEvent, by: WitnessKind) => void,
    stopped: (p: PendingReport) => void,
  ): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (!this.world.able(p.witness, p.kind)) {
        this.pending.splice(i, 1);
        this.totals.stopped++;
        stopped(p);
        continue;
      }
      p.timer -= dt;
    }
    // Calls that went through (a report drops every other call about the same crime).
    for (;;) {
      let due = -1;
      for (let i = 0; i < this.pending.length; i++)
        if (this.pending[i].timer <= 0) {
          due = i;
          break;
        }
      if (due < 0) return;
      const p = this.pending[due];
      this.pending.splice(due, 1);
      this.totals.reports++;
      report(p.event, p.kind);
      this.drop(p.event.serial);
    }
  }

  /** Calls in progress (for the HUD), soonest first is not guaranteed. */
  get calls(): number {
    let n = 0;
    for (const p of this.pending) if (p.kind === 'civilian') n++;
    return n;
  }

  clear(): void {
    this.pending.length = 0;
  }

  private calling(serial: number, witness: number): boolean {
    for (const p of this.pending) if (p.event.serial === serial && p.witness === witness) return true;
    return false;
  }

  private drop(serial: number): void {
    for (let i = this.pending.length - 1; i >= 0; i--)
      if (this.pending[i].event.serial === serial) this.pending.splice(i, 1);
  }
}
