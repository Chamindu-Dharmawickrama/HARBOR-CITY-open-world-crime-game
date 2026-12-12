/**
 * Priority voice limiter. A fixed number of voice slots; a new sound takes a free slot, else it
 * steals the least important playing voice if it is itself more important, else it is dropped.
 *
 * Importance = priority × audibility × age factor: a quiet, old footstep goes before a loud,
 * fresh gunshot. Pure bookkeeping (no Web Audio), so it is unit-tested; the voice pool owns the
 * nodes and asks this class which slot to use.
 */
export class VoiceLimiter {
  private readonly busy: Uint8Array;
  private readonly priority: Float32Array;
  private readonly audibility: Float32Array;
  private readonly started: Float64Array;
  private readonly busOf: Int8Array;
  private readonly perBus: Int32Array;
  private count = 0;
  /** Voices cut to make room for a more important one (since the last reset). */
  steals = 0;
  /** New sounds refused because everything playing mattered more. */
  dropped = 0;
  /** Most voices playing at once (since the last reset). */
  peak = 0;
  /** Whether the last successful `acquire` stole a playing voice. */
  lastStolen = false;
  /** The bus of the voice the last `acquire` stole (−1: none). */
  lastStolenBus = -1;

  constructor(
    readonly capacity: number,
    readonly busCount: number,
    /** Seconds over which a voice's importance halves (old one-shots are mostly tail). */
    private readonly ageHalfLife = 1.2,
  ) {
    this.busy = new Uint8Array(capacity);
    this.priority = new Float32Array(capacity);
    this.audibility = new Float32Array(capacity);
    this.started = new Float64Array(capacity);
    this.busOf = new Int8Array(capacity).fill(-1);
    this.perBus = new Int32Array(busCount);
  }

  get active(): number {
    return this.count;
  }

  activeOnBus(bus: number): number {
    return this.perBus[bus] ?? 0;
  }

  isBusy(slot: number): boolean {
    return this.busy[slot] === 1;
  }

  importance(slot: number, now: number): number {
    if (this.busy[slot] !== 1) return 0;
    const age = Math.max(0, now - this.started[slot]);
    return this.priority[slot] * this.audibility[slot] * Math.pow(0.5, age / this.ageHalfLife);
  }

  /**
   * Returns the slot for a new voice, or −1 if it is dropped. `priority` is the sound's base
   * importance (e.g. 100 for the player's gun, 20 for a footstep), `audibility` its expected
   * level 0..1 at the listener.
   */
  acquire(priority: number, audibility: number, now: number, bus: number): number {
    this.lastStolen = false;
    this.lastStolenBus = -1;
    let slot = -1;
    if (this.count < this.capacity) {
      for (let i = 0; i < this.capacity; i++) {
        if (this.busy[i] === 0) {
          slot = i;
          break;
        }
      }
    } else {
      let weakest = -1;
      let weakestImportance = Infinity;
      for (let i = 0; i < this.capacity; i++) {
        const value = this.importance(i, now);
        if (value < weakestImportance) {
          weakestImportance = value;
          weakest = i;
        }
      }
      if (weakest < 0 || priority * audibility <= weakestImportance) {
        this.dropped++;
        return -1;
      }
      slot = weakest;
      this.lastStolen = true;
      this.lastStolenBus = this.busOf[slot];
      this.steals++;
      this.free(slot);
    }
    this.busy[slot] = 1;
    this.priority[slot] = priority;
    this.audibility[slot] = audibility;
    this.started[slot] = now;
    this.busOf[slot] = bus;
    this.perBus[bus]++;
    this.count++;
    if (this.count > this.peak) this.peak = this.count;
    return slot;
  }

  /** Updates how audible a playing voice is (it moved, or got occluded). */
  setAudibility(slot: number, audibility: number): void {
    if (this.busy[slot] === 1) this.audibility[slot] = audibility;
  }

  release(slot: number): void {
    if (slot < 0 || slot >= this.capacity || this.busy[slot] !== 1) return;
    this.free(slot);
  }

  resetStats(): void {
    this.steals = 0;
    this.dropped = 0;
    this.peak = this.count;
  }

  private free(slot: number): void {
    const bus = this.busOf[slot];
    if (bus >= 0) this.perBus[bus]--;
    this.busy[slot] = 0;
    this.busOf[slot] = -1;
    this.count--;
  }
}
