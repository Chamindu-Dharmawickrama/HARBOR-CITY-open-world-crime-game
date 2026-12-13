import { describe, expect, it } from 'vitest';
import v1Fixture from './fixtures/save-v1.json';
import v2Fixture from './fixtures/save-v2.json';
import { MemorySaveBackend, type SaveBackend } from './save-backend';
import { SAVE_VERSION, type SaveGame } from './save-game';
import { readSave } from './save-migrations';
import { SaveStore } from './save-store';

function game(savedAt: number, money = 100): SaveGame {
  const result = readSave(structuredClone(v2Fixture));
  if (!result.ok) throw new Error('fixture unreadable');
  return { ...result.game, savedAt, player: { ...result.game.player, money } };
}

class FailingBackend implements SaveBackend {
  readonly kind = 'broken';
  get(): Promise<unknown> {
    return Promise.reject(new Error('read refused'));
  }
  put(): Promise<void> {
    return Promise.reject(new Error('quota'));
  }
  delete(): Promise<void> {
    return Promise.reject(new Error('refused'));
  }
  keys(): Promise<string[]> {
    return Promise.resolve([]);
  }
}

describe('SaveStore', () => {
  it('lists four empty slots on a fresh backend', async () => {
    const store = new SaveStore(new MemorySaveBackend());
    const list = await store.list();
    expect(list.map((s) => s.slot)).toEqual(['auto', 'slot1', 'slot2', 'slot3']);
    expect(list.every((s) => s.state === 'empty' && s.summary === null)).toBe(true);
    expect(await store.latest()).toBeNull();
    expect(await store.load('slot1')).toBeNull();
  });

  it('saves, lists and loads a game', async () => {
    const store = new SaveStore(new MemorySaveBackend());
    const g = game(1000, 4321);
    expect(await store.save('slot2', g)).toBe(true);
    expect(await store.load('slot2')).toEqual(g);
    const info = await store.info('slot2');
    expect(info.state).toBe('ok');
    expect(info.summary?.money).toBe(4321);
    expect(info.summary?.location).toBe('Linden Heights safehouse');
  });

  it('finds the most recent save for Continue', async () => {
    const store = new SaveStore(new MemorySaveBackend());
    await store.save('slot1', game(1000));
    await store.save('auto', game(3000));
    await store.save('slot3', game(2000));
    expect((await store.latest())?.slot).toBe('auto');
    await store.remove('auto');
    expect((await store.latest())?.slot).toBe('slot3');
  });

  it('migrates an old stored save when it is loaded', async () => {
    const backend = new MemorySaveBackend();
    await backend.put('save:slot1', structuredClone(v1Fixture));
    const store = new SaveStore(backend);
    const loaded = await store.load('slot1');
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(loaded?.progress.missions).toEqual(['fresh-off-the-ferry', 'tailgate']);
    // Saving it again writes the current version.
    if (loaded) await store.save('slot1', loaded);
    expect((backend.data.get('save:slot1') as { version: number }).version).toBe(SAVE_VERSION);
  });

  it('reports corrupt and newer slots instead of throwing', async () => {
    const backend = new MemorySaveBackend();
    await backend.put('save:slot1', { version: 2, player: 'gone' });
    await backend.put('save:slot2', { ...v2Fixture, version: SAVE_VERSION + 3 });
    const store = new SaveStore(backend);
    const list = await store.list();
    expect(list.find((s) => s.slot === 'slot1')?.state).toBe('corrupt');
    expect(list.find((s) => s.slot === 'slot2')?.state).toBe('newer');
    expect(await store.load('slot1')).toBeNull();
    // A corrupt slot can be overwritten.
    await store.save('slot1', game(5));
    expect((await store.info('slot1')).state).toBe('ok');
  });

  it('survives a backend that refuses everything', async () => {
    const store = new SaveStore(new FailingBackend());
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      expect(await store.save('slot1', game(1))).toBe(false);
      expect((await store.info('slot1')).state).toBe('corrupt');
      expect(await store.latest()).toBeNull();
      await store.remove('slot1');
    } finally {
      console.warn = warn;
    }
  });

  it('keeps stored copies independent of the caller', async () => {
    const backend = new MemorySaveBackend();
    const store = new SaveStore(backend);
    const g = game(1);
    await store.save('slot1', g);
    const loaded = await store.load('slot1');
    expect(loaded).not.toBe(g);
    expect(loaded).toEqual(g);
  });
});
