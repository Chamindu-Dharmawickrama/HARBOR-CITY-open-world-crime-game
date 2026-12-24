import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { given } from '../../core/testing/known-bug';
import type { CityDef } from '../gen/types';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { WorkerPool } from './worker-pool';

/** A worker that answers at once until it dies. */
class FakeWorker {
  static all: FakeWorker[] = [];
  /** Whoever builds this chunk dies of it. */
  static deadly = '';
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
      if (request.type === 'build' && request.key === FakeWorker.deadly) this.die();
      else if (request.type === 'init') this.answer({ type: 'ready' });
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
    if (this.dead) return;
    this.dead = true;
    this.onerror?.({ message: 'out of memory' });
  }

  private answer(message: WorkerResponse): void {
    if (!this.dead) this.onmessage?.({ data: message });
  }
}

beforeEach(() => {
  FakeWorker.all = [];
  FakeWorker.deadly = '';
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

  it('REG-R04: chunks on their way arrive although their worker dies', async () => {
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

  it('REG-R04: chunks asked for after a worker has died arrive too', async () => {
    const pool = new WorkerPool(2, {} as CityDef, 1);
    await pool.ready();
    FakeWorker.all[0].die();
    const keys = ['2,0', '2,1', '2,2'];
    expect(await arrivals(keys.map((k) => pool.build(k, 'groundCoarse', false)))).toEqual(keys);
  });

  it('reports a dead worker and has another one in its place', async () => {
    const pool = new WorkerPool(2, {} as CityDef, 1);
    const failures: string[] = [];
    pool.onFailure = (error) => failures.push(error.message);
    await pool.ready();
    FakeWorker.all[1].die();
    expect(failures).toEqual(['out of memory']);
    expect(pool.size).toBe(2);
    expect(FakeWorker.all).toHaveLength(3);
  });

  it('gives a chunk up that kills every worker, and goes on with the others', async () => {
    const pool = new WorkerPool(1, {} as CityDef, 1);
    await pool.ready();
    FakeWorker.deadly = '9,9';
    await expect(pool.build('9,9', 'groundCoarse', false)).rejects.toThrow('out of memory');
    expect(await arrivals([pool.build('0,0', 'groundCoarse', false)])).toEqual(['0,0']);
    expect(pool.inFlight).toBe(0);
    expect(FakeWorker.all).toHaveLength(3);
  });

  it('does not replace workers for ever, and says no when none is left', async () => {
    const pool = new WorkerPool(1, {} as CityDef, 1);
    for (let i = 0; pool.size > 0; i++) {
      given(i < 50, 'the pool gives up at some point');
      await pool.ready();
      FakeWorker.all[i].die();
    }
    await expect(pool.build('0,0', 'groundCoarse', false)).rejects.toThrow('no world worker is left');
  });

  it('a worker that fails while it starts is not replaced', async () => {
    const pool = new WorkerPool(1, {} as CityDef, 1);
    const ready = pool.ready();
    FakeWorker.all[0].die();
    await expect(ready).rejects.toThrow('out of memory');
    await expect(pool.ready()).rejects.toThrow('no world worker is left');
    expect(FakeWorker.all).toHaveLength(1);
  });
});
