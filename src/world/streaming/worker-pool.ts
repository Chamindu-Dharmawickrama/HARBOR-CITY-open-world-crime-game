import type { CityDef } from '../gen/types';
import type { ChunkKey } from '../mesh/chunk-index';
import type { LandmarkMeshes } from '../mesh/landmark-mesh';
import type { ChunkPiece, PieceResult } from '../mesh/world-mesh-factory';
import type { WorkerRequest, WorkerResponse } from './protocol';

/** A request goes to a second worker when its first one dies. A third would probably die of it too. */
const MAX_SENDS = 2;
/** After this many deaths something is wrong for good: the pool goes on with the workers it has left. */
const MAX_REPLACEMENTS = 8;

type PoolRequest = Extract<WorkerRequest, { id: number }>;

interface Pending {
  readonly request: PoolRequest;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  slot: Slot;
  sends: number;
}

interface Slot {
  readonly worker: Worker;
  readonly ready: Promise<void>;
  /** It has generated the city once: when it dies now, a new one can take its place. */
  started: boolean;
  inFlight: number;
}

/**
 * A small pool of world-generation workers with promise-based requests. A worker that dies (out of
 * memory, a script error) is replaced, and the requests it had not answered go to another one.
 */
export class WorkerPool {
  /** Told about each worker that died. */
  onFailure: ((error: Error) => void) | null = null;
  private readonly slots: Slot[] = [];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private opened = 0;
  private replacements = 0;

  constructor(
    count: number,
    private readonly city: CityDef,
    private readonly seed: number,
  ) {
    for (let i = 0; i < count; i++) this.open();
  }

  get size(): number {
    return this.slots.length;
  }

  get inFlight(): number {
    return this.pending.size;
  }

  /** Resolves when every worker has generated the city, rejects when one could not. */
  ready(): Promise<void> {
    if (this.slots.length === 0) return Promise.reject(new Error('no world worker is left'));
    return Promise.all(this.slots.map((s) => s.ready)).then(() => undefined);
  }

  build(key: ChunkKey, piece: ChunkPiece, colliders: boolean): Promise<PieceResult> {
    return this.send({ type: 'build', id: 0, key, piece, colliders }) as Promise<PieceResult>;
  }

  landmarks(): Promise<LandmarkMeshes> {
    return this.send({ type: 'landmarks', id: 0 }) as Promise<LandmarkMeshes>;
  }

  dispose(): void {
    for (const slot of this.slots) slot.worker.terminate();
    this.slots.length = 0;
    for (const entry of this.pending.values()) entry.reject(new Error('worker pool disposed'));
    this.pending.clear();
  }

  private open(): void {
    const worker = new Worker(new URL('./world-worker.ts', import.meta.url), {
      type: 'module',
      name: `world-${this.opened++}`,
    });
    let markReady: () => void = () => undefined;
    let markFailed: (e: Error) => void = () => undefined;
    const ready = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      markFailed = reject;
    });
    // Whoever waits for `ready()` hears of a failure; nobody waits for a replacement.
    ready.catch(() => undefined);
    const slot: Slot = { worker, ready, started: false, inFlight: 0 };
    worker.onmessage = (event: MessageEvent<WorkerResponse>): void => {
      const message = event.data;
      if (message.type === 'ready') {
        slot.started = true;
        markReady();
      } else if (message.type === 'error' && message.id < 0) {
        const error = new Error(message.message);
        markFailed(error);
        this.retire(slot, error);
      } else this.settle(message);
    };
    worker.onerror = (event): void => {
      const error = new Error(event.message || 'world worker failed');
      markFailed(error);
      this.retire(slot, error);
    };
    const init: WorkerRequest = { type: 'init', seed: this.seed, city: this.city };
    worker.postMessage(init);
    this.slots.push(slot);
  }

  private settle(message: Exclude<WorkerResponse, { type: 'ready' }>): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    entry.slot.inFlight--;
    if (message.type === 'error') entry.reject(new Error(message.message));
    else if (message.type === 'built') entry.resolve(message.result);
    else entry.resolve(message.meshes);
  }

  /** Takes a dead worker out, opens another one, and passes on what it had not answered. */
  private retire(slot: Slot, error: Error): void {
    const i = this.slots.indexOf(slot);
    if (i < 0) return;
    this.slots.splice(i, 1);
    slot.worker.terminate();
    // One that never got as far as the city would not get there the second time either.
    if (slot.started && this.replacements < MAX_REPLACEMENTS) {
      this.replacements++;
      this.open();
    }
    for (const [id, entry] of this.pending) {
      if (entry.slot !== slot) continue;
      const next = entry.sends < MAX_SENDS ? this.leastBusy() : null;
      if (next) this.dispatch(entry, next);
      else {
        this.pending.delete(id);
        entry.reject(error);
      }
    }
    this.onFailure?.(error);
  }

  private leastBusy(): Slot | null {
    let best: Slot | null = null;
    for (const slot of this.slots) if (!best || slot.inFlight < best.inFlight) best = slot;
    return best;
  }

  private dispatch(entry: Pending, slot: Slot): void {
    entry.slot = slot;
    entry.sends++;
    slot.inFlight++;
    slot.worker.postMessage(entry.request);
  }

  private send(request: PoolRequest): Promise<unknown> {
    const slot = this.leastBusy();
    if (!slot) return Promise.reject(new Error('no world worker is left'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const entry: Pending = { request: { ...request, id }, resolve, reject, slot, sends: 0 };
      this.pending.set(id, entry);
      this.dispatch(entry, slot);
    });
  }
}
