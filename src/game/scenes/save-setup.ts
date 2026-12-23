import { ECONOMY } from '../../content/economy';
import { WEAPONS, weaponById } from '../../content/weapons';
import type { AmmoType } from '../../combat/weapons/weapon-def';
import { isWeatherKind } from '../../core/weather';
import { CommandError } from '../../debug/command-registry';
import { SAVE_VERSION, isSaveSlot, type SaveGame, type SavedVehicle } from '../../save/save-game';
import type { SlotInfo } from '../../save/save-store';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import { START_HOUR, type Engine } from '../engine';
import type { MenuHost } from '../menu-host';
import type { SaveService } from '../save-service';
import type { CombatHandle } from './combat-setup';
import type { ActivityHandle } from './activity-setup';
import type { EconomyHandle } from './economy-setup';
import type { EnvironmentHandle } from './environment-setup';
import type { MapHandle } from './map-setup';
import type { MissionHandle } from './mission-setup';
import type { PlayerHandle } from './player-setup';
import type { PoliceHandle } from './police-setup';

export interface SaveSceneDeps {
  readonly saves: SaveService;
  readonly host: MenuHost;
  readonly handle: PlayerHandle;
  readonly driving: PlayerVehicleController;
  readonly combat: CombatHandle;
  readonly police: PoliceHandle;
  readonly missions: MissionHandle | null;
  readonly economy: EconomyHandle;
  /** Side activities (records, Stashes); null in scenes without them. */
  readonly activities: ActivityHandle | null;
  readonly environment: EnvironmentHandle;
  readonly map: MapHandle;
  /** District name at a point ("Gantry Point"), for save locations. */
  readonly districtName: (x: number, z: number) => string;
}

export interface SaveHandle {
  /** A fresh game: the arrival spot, starting cash, no weapons, no progress. */
  readonly newGame: () => void;
}

/** The most rounds of an ammo type any weapon holds in reserve. */
function ammoCap(type: string): number {
  let cap = 0;
  for (const w of WEAPONS) if (w.ammo === type) cap = Math.max(cap, w.maxAmmo);
  return cap;
}

/**
 * Saves for the city: what a save holds (player, money, weapons, outfits, clock and weather, story
 * progress, garages, stats), putting one back, a new game, the autosave at mission checkpoints
 * (spaced) and passes, `?load=<slot>` at boot, and the `save` / `load` / `saves` / `newgame` commands.
 */
export function setupSaves(engine: Engine, deps: SaveSceneDeps): SaveHandle {
  const { bus, commands, probes, params } = engine;
  const { saves, handle, driving, combat, police, missions, economy, environment, map } = deps;
  const { player } = handle;
  const inventory = combat.player.inventory;

  const capture = (): SaveGame => {
    const v = driving.vehicle;
    const p = v ? v.sim.body.translation() : player.motor.position;
    const vitals = player.vitals;
    const ammo: Record<string, number> = {};
    for (const w of inventory.weapons) if (w.def.ammo) ammo[w.def.ammo] = inventory.reserve(w.def.ammo);
    const garages: Record<string, SavedVehicle[]> = {};
    for (const [id, g] of economy.garages)
      garages[id] = g.cars.map((c) => ({ model: c.model, colour: c.colour }));
    const at = economy.atSafehouse();
    return {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      seed: params.seed,
      playTime: economy.playTime,
      location: at ? at.def.name : deps.districtName(p.x, p.z),
      player: {
        x: at ? at.door.x : p.x,
        y: at ? at.door.y : p.y,
        z: at ? at.door.z : p.z,
        yaw: at ? at.door.yaw : player.motor.yaw,
        health: vitals.health > 0 ? vitals.health : vitals.maxHealth,
        armor: vitals.armor,
        money: police.wallet.money,
        outfit: economy.wardrobe.wearing,
        outfits: [...economy.wardrobe.owned],
        weapons: inventory.weapons
          .filter((w) => w.def.id !== 'fists')
          .map((w) => ({ id: w.def.id, mag: w.mag })),
        ammo,
        equipped: inventory.current.def.id,
      },
      world: { hours: engine.timeOfDay.hours, weather: environment.weather.kind },
      progress: {
        missions: missions ? [...missions.board.passed] : [],
        ...(deps.activities ? deps.activities.capture() : { stashes: [], activities: {} }),
      },
      garages,
      stats: economy.stats.snapshot(),
    };
  };

  const apply = (game: SaveGame): void => {
    missions?.restore(game.progress.missions);
    deps.activities?.restore(game.progress);
    police.clearHeat('load');
    if (driving.busy) driving.forceExit();
    const g = game.player;
    const at = { x: g.x, y: g.y, z: g.z, yaw: g.yaw };
    if (!player.alive || player.cuffed) player.respawn(at);
    else handle.placePlayer(at);
    const vitals = player.vitals;
    vitals.health = Math.max(1, Math.min(vitals.maxHealth, g.health));
    vitals.armor = Math.max(0, Math.min(vitals.maxArmor, g.armor));
    police.wallet.money = g.money;
    // Weapons: exactly the saved ones, magazines and reserves.
    inventory.clear();
    for (const w of g.weapons) {
      const def = weaponById(w.id);
      if (!def) continue;
      inventory.give(def, 0);
      const state = inventory.get(def.id);
      if (state) state.mag = Math.max(0, Math.min(def.magazine, w.mag));
    }
    for (const [type, rounds] of Object.entries(g.ammo)) {
      const cap = ammoCap(type);
      if (cap > 0) inventory.addAmmo(type as AmmoType, rounds, cap);
    }
    if (!inventory.equip(g.equipped)) inventory.equip('fists');
    // Outfits.
    economy.wardrobe.owned.clear();
    economy.wardrobe.owned.add('');
    for (const o of g.outfits) economy.wardrobe.owned.add(o);
    economy.wear(g.outfit);
    // The world.
    engine.timeOfDay.set(game.world.hours);
    if (params.weather === null && isWeatherKind(game.world.weather))
      environment.weather.set(game.world.weather, 0);
    for (const [id, garage] of economy.garages) garage.restore(game.garages[id] ?? []);
    economy.stats.restore(game.stats);
    economy.playTime = game.playTime;
    economy.resetWorld();
    map.setWaypoint(null);
  };
  saves.capture = capture;
  saves.apply = apply;
  saves.blocked = () => (!player.alive || player.cuffed ? 'You cannot save right now.' : '');

  const fresh = (): SaveGame => ({
    version: SAVE_VERSION,
    savedAt: 0,
    seed: params.seed,
    playTime: 0,
    location: '',
    player: {
      x: handle.spawn.x,
      y: handle.spawn.y,
      z: handle.spawn.z,
      yaw: handle.spawn.yaw,
      health: player.vitals.maxHealth,
      armor: 0,
      money: ECONOMY.startingCash,
      outfit: '',
      outfits: [''],
      weapons: [],
      ammo: {},
      equipped: 'fists',
    },
    world: { hours: params.time ?? START_HOUR, weather: 'clear' },
    progress: { missions: [], stashes: [], activities: {} },
    garages: {},
    stats: {},
  });
  const newGame = (): void => apply(fresh());

  // ---- autosave: mission checkpoints (spaced) and passes -----------------------------------------------
  let lastAuto = -Infinity;
  let autosaves = 0;
  const autosave = (force: boolean): void => {
    const now = engine.clock.time;
    if (!force && now - lastAuto < ECONOMY.autosaveSpacing) return;
    lastAuto = now;
    void saves.save('auto', true).then((status) => {
      if (status === 'Autosaved.') autosaves++;
    });
  };
  // Something broke: write down what there is, unless it would be gone after a reload anyway.
  engine.rescue = async () => !saves.volatile && (await saves.save('auto', true)) === 'Autosaved.';
  bus.on('mission:checkpoint', ({ job }) => {
    if (!job) autosave(false);
  });
  bus.on('mission:passed', ({ job }) => {
    if (!job) autosave(true);
  });

  // A save from another city seed reloaded the page with ?load=<slot>.
  if (params.load) {
    const slot = params.load;
    void saves.load(slot).then((status) => {
      console.info(`[saves] ${slot}: ${status}`);
      const url = new URL(window.location.href);
      url.searchParams.delete('load');
      window.history.replaceState(null, '', url.toString());
    });
  }

  // ---- debug surface (saving is asynchronous: commands start it, the probe shows the result) ----------
  let slots: SlotInfo[] = [];
  const refreshSlots = (): void => {
    void saves.list().then((list) => {
      slots = list;
    });
  };
  bus.on('game:saved', refreshSlots);
  refreshSlots();
  const slotArg = (args: readonly string[], i: number): 'auto' | 'slot1' | 'slot2' | 'slot3' => {
    const slot = args[i] ?? 'slot1';
    if (!isSaveSlot(slot)) throw new CommandError('Slots: auto, slot1, slot2, slot3.');
    return slot;
  };
  commands.register({
    name: 'save',
    usage: 'save [auto|slot1|slot2|slot3]',
    help: 'Saves the game to a slot (default slot1); see the saves probe',
    run: (args) => {
      const slot = slotArg(args, 0);
      void saves.save(slot, slot === 'auto');
      return `Saving to ${slot}…`;
    },
  });
  commands.register({
    name: 'load',
    usage: 'load [auto|slot1|slot2|slot3]',
    help: 'Loads a save slot (default slot1); see the saves probe',
    run: (args) => {
      const slot = slotArg(args, 0);
      void saves.load(slot).then((status) => {
        if (status === 'Game loaded.' && deps.host.isOpen) deps.host.close();
      });
      return `Loading ${slot}…`;
    },
  });
  commands.register({
    name: 'saves',
    usage: 'saves [delete <slot>]',
    help: 'Lists the save slots (as last read), or deletes one',
    run: (args) => {
      if (args[0] === 'delete') {
        const slot = slotArg(args, 1);
        void saves.store.remove(slot).then(refreshSlots);
        return `Deleting ${slot}…`;
      }
      refreshSlots();
      return slots
        .map((s) =>
          s.summary
            ? `${s.slot}: ${s.summary.location} · ${s.summary.money} · ${s.summary.missions} missions`
            : `${s.slot}: ${s.state}`,
        )
        .join('\n');
    },
  });
  commands.register({
    name: 'newgame',
    help: 'Starts a new game (the save slots are kept)',
    run: () => {
      newGame();
      return 'New game.';
    },
  });
  probes.register('saves', () => ({
    backend: saves.volatile ? 'memory' : 'indexeddb',
    saves: saves.saves,
    loads: saves.loads,
    autosaves,
    lastSlot: saves.lastSlot,
    status: saves.lastStatus,
    busy: saves.busy,
    slots: slots.map((s) => ({ slot: s.slot, state: s.state, summary: s.summary ? { ...s.summary } : null })),
  }));
  probes.register('progress', () => {
    const v = driving.vehicle;
    const p = v ? v.sim.body.translation() : player.motor.position;
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      health: player.vitals.health,
      armor: player.vitals.armor,
      money: police.wallet.money,
      weapons: inventory.weapons.map((w) => ({
        id: w.def.id,
        mag: w.mag,
        reserve: inventory.reserve(w.def.ammo),
      })),
      equipped: inventory.current.def.id,
      outfit: economy.wardrobe.wearing,
      outfits: [...economy.wardrobe.owned].sort(),
      hours: engine.timeOfDay.hours,
      weather: environment.weather.kind,
      missions: missions ? [...missions.board.passed].sort() : [],
      garages: Object.fromEntries([...economy.garages].map(([id, g]) => [id, g.cars.map((c) => c.model)])),
      stats: economy.stats.snapshot(),
      playTime: economy.playTime,
    };
  });
  return { newGame };
}
