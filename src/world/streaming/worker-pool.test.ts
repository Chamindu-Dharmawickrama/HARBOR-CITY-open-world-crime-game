import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { given, knownBug } from '../../core/testing/known-bug';
import type { CityDef } from '../gen/types';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { WorkerPool } from './worker-pool';

/** A worker that answers at once until it dies. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: WorkerResponse }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  /** Requests it takes but does not answer any more. */
  silent = false;
  private dead = false;

  constructor() {
    FakeWorker.all.push(this);
  }

  postMessage(request: WorkerRequest): void {
    if (this.dead || this.silent) return;
    queueMicrotask(() => {
      if (request.type === 'init') this.answer({ type: 'ready' });
      else if (request.type === 'build')
        this.answer({
          type: 'built',
          id: request.id,
          result: { key: request.key, piece: request.piece, mesh: {} as never, colliders: null },
        });
    });
  }

  terminate(): void {
    this.dead = true;
  }

  /** What the browser does when a worker runs out of memory or its script throws. */
  die(): void {
    this.dead = true;
    this.onerror?.({ message: 'out of memory' });
  }

  private answer(message: WorkerResponse): void {
    if (!this.dead) this.onmessage?.({ data: message });
  }
}

beforeEach(() => {
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => void vi.unstubAllGlobals());

/** Chunks that arrive within a moment. */
async function arrivals(requests: Promise<{ key: string }>[]): Promise<string[]> {
  const arrived: string[] = [];
  for (const request of requests)
    request.then(
      ({ key }) => arrived.push(key),
      () => undefined,
    );
  await new Promise((resolve) => setTimeout(resolve, 20));
  return arrived.sort();
}

describe('WorkerPool', () => {
  it('spreads requests over its workers and delivers every chunk', async () => {
    const pool = new WorkerPool(2, {} as CityDef, 1);
    await pool.ready();
    const keys = ['0,0', '0,1', '1,0', '1,1'];
    expect(await arrivals(keys.map((k) => pool.build(k, 'groundCoarse', false)))).toEqual(keys);
    expect(pool.inFlight).toBe(0);
  });

  knownBug('REG-R04: chunks on their way arrive although their worker dies', async () => {
    const pool = new WorkerPool(2, {} as CityDef, 1);
    await pool.ready();
    const [first] = FakeWorker.all;
    given(FakeWorker.all.length === 2, 'the pool has two workers');
    first.silent = true;
    const keys = ['0,0', '0,1', '1,0', '1,1'];
    const requests = keys.map((k) => pool.build(k, 'groundCoarse', false));
    first.die();
    expect(await arrivals(requests)).toEqual(keys);
  });

  knownBug('REG-R04: chunks asked for after a worker has died arrive too', async () => {
    const pool = new WorkerPool(2, {} as CityDef, 1);
    await pool.ready();
    FakeWorker.all[0].die();
    const keys = ['2,0', '2,1', '2,2'];
    expect(await arrivals(keys.map((k) => pool.build(k, 'groundCoarse', false)))).toEqual(keys);
  });
});
