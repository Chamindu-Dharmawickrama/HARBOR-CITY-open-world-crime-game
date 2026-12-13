import { describe, expect, it } from 'vitest';
import v1Fixture from './fixtures/save-v1.json';
import v2Fixture from './fixtures/save-v2.json';
import { formatPlayTime, SAVE_VERSION, summarize } from './save-game';
import { readSave, SAVE_MIGRATIONS } from './save-migrations';

describe('save migrations', () => {
  it('has one migration per version step', () => {
    expect(SAVE_MIGRATIONS.length).toBe(SAVE_VERSION - 1);
  });

  it('upgrades the v1 fixture to the current version', () => {
    const result = readSave(structuredClone(v1Fixture));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migratedFrom).toBe(1);
    const g = result.game;
    expect(g.version).toBe(SAVE_VERSION);
    expect(g.seed).toBe(74613);
    expect(g.savedAt).toBe(1796000000000);
    // Kept as stored.
    expect(g.player).toMatchObject({
      x: -742.5,
      y: 3.2,
      z: 455.25,
      yaw: 1.25,
      health: 82,
      armor: 40,
      money: 2350,
      equipped: 'pistol',
    });
    expect(g.player.weapons).toEqual([
      { id: 'fists', mag: 0 },
      { id: 'pistol', mag: 9 },
      { id: 'shotgun', mag: 4 },
    ]);
    expect(g.player.ammo).toEqual({ pistol: 64, shell: 18 });
    expect(g.world).toEqual({ hours: 21.5, weather: 'rain' });
    // Moved under progress.
    expect(g.progress.missions).toEqual(['fresh-off-the-ferry', 'tailgate']);
    expect('missions' in g).toBe(false);
    // New in v2: defaults.
    expect(g.player.outfit).toBe('');
    expect(g.player.outfits).toEqual([]);
    expect(g.progress.stashes).toEqual([]);
    expect(g.progress.activities).toEqual({});
    expect(g.garages).toEqual({});
    expect(g.stats).toEqual({});
    expect(g.playTime).toBe(0);
    expect(g.location).toBe('');
  });

  it('reads the v2 fixture unchanged', () => {
    const result = readSave(structuredClone(v2Fixture));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migratedFrom).toBe(2);
    expect(result.game).toEqual(v2Fixture);
  });

  it('round-trips a migrated save through JSON', () => {
    const first = readSave(structuredClone(v1Fixture));
    if (!first.ok) throw new Error('v1 fixture unreadable');
    const again = readSave(JSON.parse(JSON.stringify(first.game)));
    expect(again.ok && again.game).toEqual(first.game);
  });

  it('rejects empty, corrupt and newer data without throwing', () => {
    expect(readSave(undefined)).toEqual({ ok: false, reason: 'empty' });
    expect(readSave(null)).toEqual({ ok: false, reason: 'empty' });
    expect(readSave('not a save')).toEqual({ ok: false, reason: 'corrupt' });
    expect(readSave([1, 2])).toEqual({ ok: false, reason: 'corrupt' });
    expect(readSave({ version: 0 })).toEqual({ ok: false, reason: 'corrupt' });
    expect(readSave({ version: '2' })).toEqual({ ok: false, reason: 'corrupt' });
    expect(readSave({ ...v2Fixture, player: { ...v2Fixture.player, x: 'east' } })).toEqual({
      ok: false,
      reason: 'corrupt',
    });
    expect(readSave({ ...v2Fixture, world: null })).toEqual({ ok: false, reason: 'corrupt' });
    expect(readSave({ ...v2Fixture, version: SAVE_VERSION + 1 })).toEqual({ ok: false, reason: 'newer' });
  });

  it('sanitises values it can repair', () => {
    const result = readSave({
      ...v2Fixture,
      player: {
        ...v2Fixture.player,
        health: -5,
        money: 12.6,
        outfits: ['a', 'a', 3, 'b'],
        weapons: [{ id: 'pistol', mag: 3.6 }, { id: 'pistol', mag: 1 }, { mag: 2 }, 'smg'],
        ammo: { pistol: -4, smg: 'lots', rifle: 30 },
      },
      world: { hours: 26.5, weather: 7 },
      garages: { linden: [{ model: 'vortex', colour: 1 }, { colour: 2 }], bad: 'x' },
      stats: { kills: -1, shots: 3, name: 'x' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const g = result.game;
    expect(g.player.health).toBe(1);
    expect(g.player.money).toBe(13);
    expect(g.player.outfits).toEqual(['a', 'b']);
    expect(g.player.weapons).toEqual([{ id: 'pistol', mag: 4 }]);
    expect(g.player.ammo).toEqual({ pistol: 0, rifle: 30 });
    expect(g.world).toEqual({ hours: 2.5, weather: 'clear' });
    expect(g.garages).toEqual({ linden: [{ model: 'vortex', colour: 1 }] });
    expect(g.stats).toEqual({ kills: 0, shots: 3 });
  });

  it('summarises a save for the slot list', () => {
    const result = readSave(structuredClone(v2Fixture));
    if (!result.ok) throw new Error('v2 fixture unreadable');
    expect(summarize('slot2', result.game)).toEqual({
      slot: 'slot2',
      savedAt: 1797000000000,
      location: 'Linden Heights safehouse',
      playTime: 7385,
      money: 18420,
      missions: 3,
      seed: 74613,
    });
    expect(formatPlayTime(7385)).toBe('2 h 03 min');
    expect(formatPlayTime(59)).toBe('0 min');
    expect(formatPlayTime(720)).toBe('12 min');
  });
});
