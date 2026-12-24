import type { NpcCharacter } from '../characters/npc/npc-character';
import type { NpcManager } from '../characters/npc/npc-manager';
import type { VehicleInstance, VehicleManager } from '../vehicles/vehicle-manager';

/** Side of a cell of the grid (m), and the number of cells it is folded into (a power of two). */
const CELL = 4;
const BUCKETS = 1024;
/** From this radius on looking at everybody is cheaper than looking through the cells (m). */
const WIDE = 14;

/**
 * Who is near? One index of all people on foot and all vehicles, for everybody who asks in a step: walking round each
 * other, jumping out of the way, senses. Whoever asks first in a step brings it up to date (`refresh`).
 */
export class Nearby {
  readonly people: NpcCharacter[] = [];
  readonly vehicles: VehicleInstance[] = [];
  private x = new Float64Array(128);
  private z = new Float64Array(128);
  private next = new Int32Array(128);
  private readonly heads = new Int32Array(BUCKETS);
  private vx = new Float64Array(128);
  private vz = new Float64Array(128);
  private at = -1;

  constructor(
    private readonly npcs: NpcManager,
    private readonly manager: VehicleManager,
  ) {}

  /** `step`: number of the fixed step. */
  refresh(step: number): void {
    if (step === this.at) return;
    this.at = step;
    const { people, vehicles, heads } = this;
    people.length = 0;
    heads.fill(-1);
    for (const npc of this.npcs.npcs) {
      if (npc.seat) continue;
      const i = people.length;
      if (i >= this.x.length) this.grow();
      const { x, z } = npc.feet;
      const bucket = bucketOf(Math.floor(x / CELL), Math.floor(z / CELL));
      people.push(npc);
      this.x[i] = x;
      this.z[i] = z;
      this.next[i] = heads[bucket];
      heads[bucket] = i;
    }
    vehicles.length = 0;
    for (const v of this.manager.vehicles) {
      const i = vehicles.length;
      if (i >= this.vx.length) {
        this.vx = widen(this.vx);
        this.vz = widen(this.vz);
      }
      const { x, z } = v.sim.body.translation(place);
      vehicles.push(v);
      this.vx[i] = x;
      this.vz[i] = z;
    }
  }

  /** People on foot (also those who lie there) within `radius` of (x, z). */
  peopleWithin(x: number, z: number, radius: number, out: NpcCharacter[]): NpcCharacter[] {
    out.length = 0;
    const r2 = radius * radius;
    if (radius > WIDE) {
      for (let i = 0; i < this.people.length; i++)
        if ((this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 <= r2) out.push(this.people[i]);
      return out;
    }
    const cx1 = Math.floor((x + radius) / CELL);
    const cz1 = Math.floor((z + radius) / CELL);
    for (let cx = Math.floor((x - radius) / CELL); cx <= cx1; cx++)
      for (let cz = Math.floor((z - radius) / CELL); cz <= cz1; cz++)
        for (let i = this.heads[bucketOf(cx, cz)]; i >= 0; i = this.next[i]) {
          // Far cells share a bucket.
          if (Math.floor(this.x[i] / CELL) !== cx || Math.floor(this.z[i] / CELL) !== cz) continue;
          if ((this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 <= r2) out.push(this.people[i]);
        }
    return out;
  }

  /** Vehicles whose middle is within `radius` of (x, z). */
  vehiclesWithin(x: number, z: number, radius: number, out: VehicleInstance[]): VehicleInstance[] {
    out.length = 0;
    for (let i = 0; i < this.vehicles.length; i++)
      if ((this.vx[i] - x) ** 2 + (this.vz[i] - z) ** 2 <= radius * radius) out.push(this.vehicles[i]);
    return out;
  }

  private grow(): void {
    this.x = widen(this.x);
    this.z = widen(this.z);
    const next = new Int32Array(this.next.length * 2);
    next.set(this.next);
    this.next = next;
  }
}

const place = { x: 0, y: 0, z: 0 };

function bucketOf(cx: number, cz: number): number {
  return (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & (BUCKETS - 1);
}

function widen(from: Float64Array): Float64Array<ArrayBuffer> {
  const to = new Float64Array(from.length * 2);
  to.set(from);
  return to;
}
