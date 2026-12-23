import * as THREE from 'three';
import { PLAYER_APPEARANCE } from '../../characters/rig/appearance';
import { addArmor, heal } from '../../characters/stats/vitals';
import {
  ARMS_ITEMS,
  DROPS,
  ECONOMY,
  OUTFITS,
  PICKUP_PLACEMENTS,
  SAFEHOUSES,
  SHOPS,
} from '../../content/economy';
import { ALL_VEHICLES } from '../../content/vehicles';
import { weaponById } from '../../content/weapons';
import { CommandError } from '../../debug/command-registry';
import { Garage, GARAGE_CAPACITY } from '../../economy/garage';
import { dress } from '../../economy/outfits';
import { PickupField, PICKUP_TUNING, type Pickup, type PickupKind } from '../../economy/pickups';
import {
  placeSafehouses,
  placeShops,
  sidewalkNear,
  type PlacedSafehouse,
  type PlacedShop,
  type PlacedSpot,
} from '../../economy/places';
import { formatStat, StatLedger, STATS } from '../../economy/play-stats';
import { offerFor, type ShopCustomer, type ShopItem } from '../../economy/shop';
import { createRayHit } from '../../physics/physics-world';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { PlacePrompt } from '../../ui/hud/place-prompt';
import { ListMenu, type ListMenuModel, type ListRow } from '../../ui/menus/list-menu';
import { SafehouseMenu } from '../../ui/menus/safehouse-menu';
import type { StatLine } from '../../ui/menus/stats-panel';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { ParkingSpot } from '../../world/gen/parking';
import type { CityLayout } from '../../world/gen/types';
import type { Engine } from '../engine';
import { actionKey } from '../key-names';
import type { HostedScreen, MenuHost } from '../menu-host';
import type { SaveService } from '../save-service';
import type { CombatHandle } from './combat-setup';
import type { EnemyHandle } from './enemy-setup';
import type { MissionHandle } from './mission-setup';
import type { PlayerHandle } from './player-setup';
import type { PoliceHandle } from './police-setup';
import type { VehicleWorld } from './vehicle-setup';

/** Interaction reach at a door (m) and at a garage bay in a car (m, max speed m/s). */
const DOOR_REACH = 1.8;
const BAY_REACH = 4;
const BAY_SPEED = 2.5;
/** Markers and pickups farther than this are hidden (m). */
const SHOW_DISTANCE = 180;
const MAX_PICKUP_MESHES = 64;
const GROUND_QUERY = interactionGroups(0xffff, Group.WORLD);

const MARKER_COLOURS = { arms: 0xe07a3a, clothes: 0xd46bb3, safehouse: 0x5fd18a, garage: 0x5fd18a } as const;
const PICKUP_COLOURS: Readonly<Record<PickupKind, number>> = {
  health: 0xff5a5a,
  armor: 0x4f8cff,
  weapon: 0xffb547,
  cash: 0x5fd18a,
};

export interface Wardrobe {
  readonly owned: Set<string>;
  wearing: string;
}

export interface EconomyHandle {
  readonly stats: StatLedger;
  readonly pickups: PickupField;
  readonly shops: readonly PlacedShop[];
  readonly safehouses: readonly PlacedSafehouse[];
  readonly garages: ReadonlyMap<string, Garage>;
  readonly wardrobe: Wardrobe;
  /** Seconds of play (saved with the game). */
  playTime: number;
  /** Puts on an outfit ('' = the arrival clothes). */
  wear(outfit: string): void;
  /** The safehouse the player is saving at, or null (save location names). */
  readonly atSafehouse: () => PlacedSafehouse | null;
  /** Lines for the Stats page. */
  statLines(): readonly StatLine[];
  /** Dropped pickups gone, placed ones back (a load or a new game). */
  resetWorld(): void;
}

interface Door {
  readonly kind: 'shop' | 'safehouse';
  readonly name: string;
  readonly spot: PlacedSpot;
  readonly shop: PlacedShop | null;
  readonly safehouse: PlacedSafehouse | null;
}

export function markerMaterials(colour: number): {
  beam: THREE.MeshBasicMaterial;
  ring: THREE.MeshBasicMaterial;
} {
  return {
    beam: new THREE.MeshBasicMaterial({
      color: colour,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    ring: new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.75, depthWrite: false }),
  };
}

/** A soft light column and a ground ring (shop doors, safehouse doors, garage bays). */
export function placeMarker(
  spot: PlacedSpot,
  radius: number,
  height: number,
  materials: ReturnType<typeof markerMaterials>,
): THREE.Group {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.8, radius * 0.8, height, 20, 1, true),
    materials.beam,
  );
  beam.position.y = height / 2;
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.18, radius, 32), materials.ring);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  g.add(beam, ring);
  g.position.set(spot.x, spot.y, spot.z);
  g.name = 'placeMarker';
  return g;
}

/**
 * Money and places: Ironside Arms and Threadline shops, safehouses (save + a three-car garage
 * at a parking bay by the door), pickups in the streets and what people drop, outfits, and the
 * play statistics. Doors open their screen with the interact action; the game pauses inside.
 */
export function setupEconomy(
  engine: Engine,
  layout: CityLayout,
  parking: readonly ParkingSpot[],
  vw: VehicleWorld,
  handle: PlayerHandle,
  driving: PlayerVehicleController,
  combat: CombatHandle,
  enemies: EnemyHandle,
  police: PoliceHandle,
  missions: MissionHandle | null,
  host: MenuHost,
  saves: SaveService,
): EconomyHandle {
  const { gfx, physics, scheduler, commands, probes, bus, input, root } = engine;
  const { player } = handle;
  const inventory = combat.player.inventory;
  const rng = engine.rngs.get('economy');

  // ---- places -------------------------------------------------------------------------------------
  const serviceSpots = police.services.map((s) => ({ x: s.x, z: s.z }));
  const shops = placeShops(SHOPS, layout);
  const safehouses = placeSafehouses(SAFEHOUSES, layout, parking, [...serviceSpots, ...shops]);
  const garages = new Map<string, Garage>();
  for (const s of safehouses) {
    if (!s.bay) continue;
    garages.set(s.def.id, new Garage(s.def.id, GARAGE_CAPACITY));
    vw.parked.reserve(`garage:${s.def.id}`, s.bay.x, s.bay.z, 3);
  }
  const doors: Door[] = [
    ...shops.map((s): Door => ({ kind: 'shop', name: s.def.name, spot: s, shop: s, safehouse: null })),
    ...safehouses.map((s): Door => ({
      kind: 'safehouse',
      name: s.def.name,
      spot: s.door,
      shop: null,
      safehouse: s,
    })),
  ];
  const markers: THREE.Group[] = [];
  /** Door light columns: hidden while the player stands in them (they would wash over the view). */
  const beams: THREE.Object3D[] = [];
  const mats = {
    arms: markerMaterials(MARKER_COLOURS.arms),
    clothes: markerMaterials(MARKER_COLOURS.clothes),
    safehouse: markerMaterials(MARKER_COLOURS.safehouse),
  };
  for (const d of doors) {
    const m = placeMarker(d.spot, 0.9, 3.2, d.shop ? mats[d.shop.def.kind] : mats.safehouse);
    markers.push(m);
    const beam = m.children[0];
    if (beam) beams.push(beam);
    gfx.scene.add(m);
  }
  for (const s of safehouses)
    if (s.bay) {
      const m = placeMarker(s.bay, 2.6, 1.2, mats.safehouse);
      markers.push(m);
      gfx.scene.add(m);
    }

  // ---- wardrobe, stats ----------------------------------------------------------------------------
  const wardrobe: Wardrobe = { owned: new Set(['']), wearing: '' };
  const wear = (id: string): void => {
    const outfit = OUTFITS.find((o) => o.id === id);
    if (!outfit) return;
    wardrobe.owned.add(id);
    wardrobe.wearing = id;
    handle.restyle(dress(PLAYER_APPEARANCE, outfit));
  };
  const stats = new StatLedger();
  const economy: EconomyHandle = {
    stats,
    pickups: new PickupField(),
    shops,
    safehouses,
    garages,
    wardrobe,
    playTime: 0,
    wear,
    atSafehouse: () => currentSafehouse,
    statLines: () =>
      STATS.map((def) => ({
        label: def.label,
        value: formatStat(def.format, def.id === 'playTime' ? economy.playTime : stats.get(def.id)),
      })),
    resetWorld: () => economy.pickups.reset(),
  };
  const pickups = economy.pickups;

  // ---- shops ----------------------------------------------------------------------------------------
  const vitals = player.vitals;
  const customer: ShopCustomer = {
    get money() {
      return police.wallet.money;
    },
    get armor() {
      return vitals.armor;
    },
    get maxArmor() {
      return vitals.maxArmor;
    },
    owns: (w) => inventory.has(w),
    ammoRoom: (w) => {
      const def = weaponById(w);
      return def && def.ammo !== null ? def.maxAmmo - inventory.reserve(def.ammo) : 0;
    },
    ownsOutfit: (o) => wardrobe.owned.has(o),
    wearing: (o) => wardrobe.wearing === o,
    passed: (m) => missions?.board.passed.has(m) ?? false,
  };
  const missionTitle = (id: string): string => missions?.board.missions.find((m) => m.id === id)?.title ?? id;
  const itemName = (item: ShopItem): string => {
    switch (item.kind) {
      case 'armor':
        return 'Body armour';
      case 'outfit':
        return OUTFITS.find((o) => o.id === item.outfit)?.name ?? item.outfit;
      case 'weapon':
        return weaponById(item.weapon)?.name ?? item.weapon;
      case 'ammo':
        return `${weaponById(item.weapon)?.name ?? item.weapon} ammo`;
    }
  };
  const itemRow = (item: ShopItem): ListRow => {
    const offer = offerFor(item, customer);
    const price = `$${offer.price.toLocaleString('en-US')}`;
    let detail = '';
    if (item.kind === 'weapon') detail = item.rounds > 0 ? `with ${item.rounds} rounds` : 'melee';
    else if (item.kind === 'ammo')
      detail = offer.status === 'buy' ? `${offer.rounds} rounds` : `${item.rounds} rounds`;
    else if (item.kind === 'armor') detail = `+${item.amount} armour`;
    let value = price;
    let action = 'Buy';
    switch (offer.status) {
      case 'broke':
        detail = detail ? `${detail} · not enough cash` : 'Not enough cash';
        break;
      case 'owned':
        value = 'Owned';
        action = '';
        break;
      case 'full':
        value = 'Full';
        action = '';
        break;
      case 'needsWeapon':
        value = 'Needs the weapon';
        action = '';
        break;
      case 'locked':
        value = `After “${missionTitle(item.kind === 'weapon' || item.kind === 'ammo' ? (item.unlock ?? '') : '')}”`;
        action = '';
        break;
      case 'wear':
        value = 'Owned';
        action = 'Wear';
        break;
      case 'wearing':
        value = 'Wearing';
        action = '';
        break;
      case 'buy':
        break;
    }
    return {
      id: item.id,
      title: itemName(item),
      detail,
      value,
      action,
      enabled: offer.status === 'buy' || offer.status === 'wear',
    };
  };
  const buy = (shop: PlacedShop, item: ShopItem): string => {
    const offer = offerFor(item, customer);
    if (offer.status === 'wear' && item.kind === 'outfit') {
      wear(item.outfit);
      return `Wearing ${itemName(item)}.`;
    }
    if (offer.status !== 'buy') return '';
    if (police.charge(offer.price, 'shop') < offer.price) return 'Not enough cash.';
    switch (item.kind) {
      case 'weapon': {
        const def = weaponById(item.weapon);
        if (def) combat.player.give(def, item.rounds, true);
        break;
      }
      case 'ammo': {
        const def = weaponById(item.weapon);
        if (def?.ammo) inventory.addAmmo(def.ammo, offer.rounds, def.maxAmmo);
        break;
      }
      case 'armor':
        addArmor(vitals, item.amount);
        break;
      case 'outfit':
        wear(item.outfit);
        break;
    }
    bus.emit('shop:purchased', { shop: shop.def.id, item: item.id, price: offer.price });
    return `Bought ${itemName(item)} for $${offer.price.toLocaleString('en-US')}.`;
  };
  const shopModel = (shop: PlacedShop): ListMenuModel => {
    const items: readonly ShopItem[] =
      shop.def.kind === 'arms'
        ? ARMS_ITEMS
        : OUTFITS.map((o): ShopItem => ({
            kind: 'outfit',
            id: `o-${o.id || 'arrival'}`,
            outfit: o.id,
            price: o.price,
          }));
    return {
      title: shop.def.kind === 'arms' ? 'IRONSIDE ARMS' : 'THREADLINE',
      testid: shop.def.kind === 'arms' ? 'shop-arms' : 'shop-clothes',
      subtitle: () => `Cash $${police.wallet.money.toLocaleString('en-US')}`,
      rows: () => items.map(itemRow),
      choose: (id) => {
        const item = items.find((i) => i.id === id);
        return item ? buy(shop, item) : '';
      },
    };
  };

  // ---- screens ------------------------------------------------------------------------------------
  const list = new ListMenu(root, () => host.close());
  let listName = 'shop';
  const listScreen: HostedScreen = {
    get name() {
      return listName;
    },
    element: list.element,
    show: () => undefined,
    hide: () => list.hide(),
    back: () => true,
    navigable: true,
  };
  const openList = (name: string, model: ListMenuModel): void => {
    listName = name;
    list.show(model);
    host.open(listScreen);
  };

  let currentSafehouse: PlacedSafehouse | null = null;
  const garageModel = (s: PlacedSafehouse): ListMenuModel => {
    const garage = garages.get(s.def.id);
    return {
      title: 'GARAGE',
      testid: 'garage-menu',
      subtitle: () =>
        garage
          ? `${garage.cars.length} / ${garage.capacity} stored · drive a car into the bay and press ${actionKey(input, 'interact')} to store it`
          : '',
      rows: () =>
        garage
          ? garage.cars.map((c, i) => ({
              id: String(i),
              title: ALL_VEHICLES.find((v) => v.id === c.model)?.name ?? c.model,
              detail: `Bay ${i + 1}`,
              value: '',
              action: 'Take out',
              enabled: true,
            }))
          : [],
      choose: (id) => {
        const why = takeOut(s, Number(id));
        if (!why) host.close();
        return why;
      },
    };
  };
  const safehouseMenu = new SafehouseMenu(
    root,
    saves.slotsModel('save', missions?.board.missions.length ?? 0, () => {
      // Saving at a safehouse heals (it is a night's sleep without the clock moving).
      if (ECONOMY.safehouseHeals) heal(vitals, vitals.maxHealth);
    }),
    {
      garage: () => {
        if (currentSafehouse && garages.has(currentSafehouse.def.id))
          openList('garage', garageModel(currentSafehouse));
      },
      leave: () => host.close(),
    },
  );
  const safehouseScreen: HostedScreen = {
    name: 'safehouse',
    element: safehouseMenu.element,
    show: () => undefined,
    hide: () => safehouseMenu.hide(),
    back: () => {
      if (safehouseMenu.currentPage !== 'main') {
        safehouseMenu.back();
        return false;
      }
      return true;
    },
    navigable: true,
  };
  bus.on('menu:closed', () => {
    if (!host.isOpen) currentSafehouse = null;
  });
  const openDoor = (d: Door): void => {
    if (d.shop) {
      openList('shop', shopModel(d.shop));
      return;
    }
    const s = d.safehouse;
    if (!s) return;
    currentSafehouse = s;
    const garage = garages.get(s.def.id);
    safehouseMenu.showAt(s.def.name, garage ? `Garage (${garage.cars.length}/${garage.capacity})` : null);
    host.open(safehouseScreen);
  };

  // ---- garage -------------------------------------------------------------------------------------
  const hit = createRayHit();
  const groundY = (x: number, y: number, z: number): number =>
    physics.castRay(x, y + 1.5, z, 0, -1, 0, 6, hit, GROUND_QUERY) ? hit.y : y;
  const ownCars = new Set<number>();
  const takeOut = (s: PlacedSafehouse, index: number): string => {
    const garage = garages.get(s.def.id);
    const bay = s.bay;
    if (!garage || !bay) return '';
    const car = garage.cars[index];
    const def = car ? ALL_VEHICLES.find((v) => v.id === car.model) : undefined;
    if (!car || !def) return 'That car is gone.';
    for (const v of vw.manager.vehicles) {
      const p = v.sim.body.translation();
      if ((p.x - bay.x) ** 2 + (p.z - bay.z) ** 2 < 3.2 * 3.2) return 'The bay is blocked.';
    }
    garage.take(index);
    const v = vw.manager.spawn(def, bay.x, groundY(bay.x, bay.y, bay.z) + 0.05, bay.z, bay.yaw, {
      colour: car.colour,
      owner: 'free',
    });
    v.persistent = true;
    ownCars.add(v.id);
    police.message(`${def.name} is out in the bay`, 3);
    return '';
  };
  const storeCar = (s: PlacedSafehouse, v: VehicleInstance): void => {
    const garage = garages.get(s.def.id);
    if (!garage) return;
    if (v.wrecked || v.def.kind === 'boat' || v.owner === 'mission' || v.def.lightBar) {
      police.message('This one does not go in the garage', 3);
      return;
    }
    if (!garage.store({ model: v.def.id, colour: v.colour })) {
      police.message(`The garage is full (${garage.capacity} cars)`, 3);
      return;
    }
    vw.manager.remove(v);
    police.message(`Stored in the garage (${garage.cars.length}/${garage.capacity})`, 3);
  };

  // ---- door and bay interaction (input phase: interact must not also open a car door) ----------------
  const prompt = new PlacePrompt(root);
  let promptText = '';
  let pendingDoor: Door | null = null;
  const nearDoor = (x: number, y: number, z: number): Door | null => {
    for (const d of doors)
      if ((d.spot.x - x) ** 2 + (d.spot.z - z) ** 2 < DOOR_REACH * DOOR_REACH && Math.abs(d.spot.y - y) < 2.5)
        return d;
    return null;
  };
  const nearBay = (x: number, z: number): PlacedSafehouse | null => {
    for (const s of safehouses)
      if (s.bay && (s.bay.x - x) ** 2 + (s.bay.z - z) ** 2 < BAY_REACH * BAY_REACH) return s;
    return null;
  };
  scheduler.addFixed({
    name: 'placesInput',
    phase: 'input',
    fixedUpdate: () => {
      promptText = '';
      if (!player.alive || player.cuffed || player.placing || host.isOpen || handle.flying()) return;
      const key = actionKey(input, 'interact');
      const v = driving.vehicle;
      if (v && driving.driving) {
        const p = v.sim.body.translation();
        const s = nearBay(p.x, p.z);
        if (!s) return;
        const garage = garages.get(s.def.id);
        if (!garage) return;
        if (Math.abs(v.sim.speed) > BAY_SPEED) {
          promptText = 'Stop in the bay to store this car';
          return;
        }
        promptText = `${key}  Store in garage (${garage.cars.length}/${garage.capacity})`;
        if (input.pressed('interact')) {
          input.consume('interact');
          storeCar(s, v);
        }
        return;
      }
      if (driving.busy) return;
      const m = player.motor.position;
      const d = nearDoor(m.x, m.y, m.z);
      if (!d) return;
      if (police.wanted.level > 0) {
        promptText = `Lose the heat to go into ${d.name}`;
        return;
      }
      if (d.safehouse && missions?.busy()) {
        promptText = 'Not during a mission';
        return;
      }
      promptText = `${key}  ${d.name}`;
      if (input.pressed('interact')) {
        input.consume('interact');
        pendingDoor = d;
      }
    },
  });

  // ---- pickups --------------------------------------------------------------------------------------
  for (const placement of PICKUP_PLACEMENTS) {
    const spot = sidewalkNear(layout, placement.near.x, placement.near.z);
    if (!spot) continue;
    pickups.place({
      kind: placement.kind,
      x: spot.x,
      y: spot.y,
      z: spot.z,
      amount: placement.amount,
      weapon: placement.weapon,
      respawn: placement.respawn,
    });
  }
  const pickupName = (p: Pickup): string => {
    switch (p.kind) {
      case 'health':
        return `Health +${p.amount}`;
      case 'armor':
        return `Armour +${p.amount}`;
      case 'cash':
        return `+$${p.amount}`;
      case 'weapon':
        return weaponById(p.weapon)?.name ?? p.weapon;
    }
  };
  const accept = (p: Pickup): boolean => {
    switch (p.kind) {
      case 'health':
        if (vitals.health >= vitals.maxHealth - 0.5) return false;
        heal(vitals, p.amount);
        return true;
      case 'armor':
        if (vitals.armor >= vitals.maxArmor - 0.5) return false;
        addArmor(vitals, p.amount);
        return true;
      case 'cash':
        police.pay(p.amount, 'pickup');
        return true;
      case 'weapon': {
        const def = weaponById(p.weapon);
        if (!def) return true;
        const owned = inventory.has(def.id);
        if (owned && (def.ammo === null || inventory.reserve(def.ammo) >= def.maxAmmo)) return false;
        combat.player.give(def, p.amount, !owned && inventory.current.def.id === 'fists');
        return true;
      }
    }
  };
  const dropAt = (kind: PickupKind, x: number, y: number, z: number, amount: number, weapon = ''): void => {
    pickups.drop({ kind, x, y: groundY(x, y, z), z, amount, weapon, ttl: PICKUP_TUNING.defaultTtl });
  };
  bus.on('combat:killed', (e) => {
    if (e.victimIsPlayer) return;
    if (e.byPlayer) {
      stats.add('kills');
      if (e.headshot) stats.add('headshots');
    }
    const fighter = enemies.manager.enemies.find((en) => en.npc.entity === e.victim);
    const officer = fighter ? undefined : police.officers.enemies.find((en) => en.npc.entity === e.victim);
    const who = fighter ?? officer;
    if (who) {
      const def = weaponById(who.def.weapon);
      if (def && def.id !== 'fists') {
        const mags = fighter ? DROPS.fighterMagazines : DROPS.officerMagazines;
        dropAt('weapon', e.x, e.y, e.z, def.kind === 'melee' ? 0 : def.magazine * mags, def.id);
      }
      const cash = DROPS.fighterCash;
      if (fighter && rng.chance(cash.chance))
        dropAt('cash', e.x + 0.7, e.y, e.z + 0.4, rng.int(cash.min, cash.max + 1));
      return;
    }
    const cash = DROPS.civilianCash;
    if (rng.chance(cash.chance)) dropAt('cash', e.x, e.y, e.z, rng.int(cash.min, cash.max + 1));
  });

  // ---- statistics ---------------------------------------------------------------------------------
  const firearm = (weapon: string): boolean => weaponById(weapon)?.kind === 'firearm';
  bus.on('combat:shot', (e) => {
    if (e.shooter === handle.entity && firearm(e.weapon)) stats.add('shotsFired');
  });
  bus.on('combat:hit', (e) => {
    if (e.byPlayer && firearm(e.weapon)) stats.add('shotsHit');
  });
  bus.on('vehicle:entered', ({ vehicle, jacked }) => {
    if (ownCars.has(vehicle)) return;
    const v = vw.manager.vehicles.find((x) => x.id === vehicle);
    if (jacked || (v && (v.owner === 'parked' || v.owner === 'traffic'))) stats.add('vehiclesStolen');
    ownCars.add(vehicle);
  });
  bus.on('vehicle:exploded', () => stats.add('vehiclesDestroyed'));
  bus.on('wanted:changed', ({ level, previous, reason }) => {
    stats.max('maxHeat', level);
    if (level === 0 && previous > 0 && reason === 'evaded') stats.add('timesEvaded');
  });
  bus.on('player:arrested', () => stats.add('arrests'));
  bus.on('player:died', () => stats.add('deaths'));
  bus.on('vehicle:resprayed', () => stats.add('resprays'));
  bus.on('mission:passed', ({ job }) => {
    if (!job) stats.add('missionsPassed');
  });
  bus.on('player:money', ({ amount }) =>
    stats.add(amount > 0 ? 'moneyEarned' : 'moneySpent', Math.abs(amount)),
  );
  bus.on('pickup:collected', () => stats.add('pickups'));

  scheduler.addFixed({
    name: 'economy',
    phase: 'gameplay',
    fixedUpdate: (ctx) => {
      const dt = ctx.dt;
      economy.playTime += dt;
      const v = driving.vehicle;
      if (v && driving.driving) {
        const speed = Math.abs(v.sim.speed);
        stats.add('distanceDriven', speed * dt);
        stats.max('topSpeed', speed * 3.6);
      } else if (!driving.busy && player.alive && player.motor.mode === 'ground')
        stats.add('distanceOnFoot', player.motor.speed * dt);
      if (!player.alive || player.placing || player.cuffed) return;
      let x: number;
      let y: number;
      let z: number;
      let radius: number = PICKUP_TUNING.radius;
      if (v) {
        const p = v.sim.body.translation();
        x = p.x;
        y = p.y;
        z = p.z;
        radius = PICKUP_TUNING.vehicleRadius;
      } else {
        const p = player.motor.position;
        x = p.x;
        y = p.y;
        z = p.z;
      }
      const got = pickups.step(dt, x, y, z, radius, accept);
      for (const p of got) {
        bus.emit('pickup:collected', { kind: p.kind, item: p.weapon, amount: p.amount, x: p.x, z: p.z });
        if (p.kind !== 'cash') police.message(pickupName(p), 2);
      }
    },
  });

  // ---- render: open a door's screen, prompt, markers, pickup meshes -----------------------------------
  const pickupMeshes = new Map<PickupKind, THREE.InstancedMesh>();
  const geometries: Record<PickupKind, THREE.BufferGeometry> = {
    health: new THREE.BoxGeometry(0.42, 0.42, 0.12),
    armor: new THREE.OctahedronGeometry(0.3),
    weapon: new THREE.TetrahedronGeometry(0.34),
    cash: new THREE.BoxGeometry(0.4, 0.1, 0.22),
  };
  for (const kind of ['health', 'armor', 'weapon', 'cash'] as const) {
    const mesh = new THREE.InstancedMesh(
      geometries[kind],
      new THREE.MeshBasicMaterial({ color: PICKUP_COLOURS[kind] }),
      MAX_PICKUP_MESHES,
    );
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.name = `pickups:${kind}`;
    pickupMeshes.set(kind, mesh);
    gfx.scene.add(mesh);
  }
  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  let spin = 0;
  const camera = gfx.camera;
  scheduler.addRender({
    name: 'places',
    phase: 'ui',
    renderUpdate: (ctx) => {
      if (pendingDoor) {
        const d = pendingDoor;
        pendingDoor = null;
        if (!host.isOpen) openDoor(d);
      }
      prompt.set(host.isOpen ? '' : promptText);
      const cx = camera.position.x;
      const cz = camera.position.z;
      const show2 = SHOW_DISTANCE * SHOW_DISTANCE;
      for (const m of markers) m.visible = (m.position.x - cx) ** 2 + (m.position.z - cz) ** 2 < show2;
      const me = player.motor.position;
      for (const b of beams) {
        const at = b.parent?.position;
        if (at) b.visible = (at.x - me.x) ** 2 + (at.z - me.z) ** 2 > 2.4 * 2.4;
      }
      spin += ctx.frameSeconds * 2;
      q.setFromAxisAngle(up, spin);
      for (const mesh of pickupMeshes.values()) mesh.count = 0;
      const bob = Math.sin(spin * 1.3) * 0.08;
      for (const p of pickups.pickups) {
        if (!p.active || (p.x - cx) ** 2 + (p.z - cz) ** 2 > show2) continue;
        const mesh = pickupMeshes.get(p.kind);
        if (!mesh || mesh.count >= MAX_PICKUP_MESHES) continue;
        pos.set(p.x, p.y + 0.75 + bob, p.z);
        matrix.compose(pos, q, scale);
        mesh.setMatrixAt(mesh.count++, matrix);
      }
      for (const mesh of pickupMeshes.values()) mesh.instanceMatrix.needsUpdate = true;
    },
  });

  // ---- debug surface ------------------------------------------------------------------------------
  const doorById = (id: string | undefined): Door => {
    const d = doors.find((x) => x.shop?.def.id === id || x.safehouse?.def.id === id);
    if (!d)
      throw new CommandError(
        `Unknown place "${id ?? ''}". Try: ${doors.map((x) => x.shop?.def.id ?? x.safehouse?.def.id).join(', ')}`,
      );
    return d;
  };
  commands.register({
    name: 'place',
    usage: 'place list | tp <id> | bay <safehouse> | open <id>',
    help: 'Shops and safehouses: list, stand at a door (or a garage bay), open its screen',
    run: (args) => {
      const sub = args[0] ?? 'list';
      if (sub === 'list')
        return doors
          .map(
            (d) =>
              `${d.shop?.def.id ?? d.safehouse?.def.id} — ${d.name} (${d.spot.x.toFixed(0)}, ${d.spot.z.toFixed(0)})`,
          )
          .join('\n');
      if (sub === 'bay') {
        const s = doorById(args[1]).safehouse;
        if (!s?.bay) throw new CommandError('That safehouse has no garage bay.');
        if (driving.busy) driving.forceExit();
        handle.placePlayer({ x: s.bay.x, y: s.bay.y, z: s.bay.z, yaw: s.bay.yaw });
        return `At the ${s.def.name} bay.`;
      }
      const d = doorById(args[1]);
      if (sub === 'tp') {
        if (driving.busy) driving.forceExit();
        handle.placePlayer({ x: d.spot.x, y: d.spot.y, z: d.spot.z, yaw: d.spot.yaw });
        return `At ${d.name}.`;
      }
      if (sub === 'open') {
        pendingDoor = d;
        return `Opening ${d.name}.`;
      }
      throw new CommandError(`Unknown subcommand "${sub}".`);
    },
  });
  commands.register({
    name: 'pickup',
    usage: 'pickup <health|armor|cash|weapon:<id>> [amount] [ahead m]',
    help: 'Drops a pickup in front of the player (default 3 m; 0 = at their feet)',
    run: (args) => {
      const [kindArg = '', weaponArg = ''] = (args[0] ?? '').split(':');
      const kind = kindArg as PickupKind;
      if (kind !== 'health' && kind !== 'armor' && kind !== 'cash' && kind !== 'weapon')
        throw new CommandError('Kind: health, armor, cash or weapon:<id>.');
      const weapon = kind === 'weapon' ? weaponArg || 'pistol' : '';
      if (kind === 'weapon' && !weaponById(weapon)) throw new CommandError(`Unknown weapon "${weapon}".`);
      const amount = Number(args[1] ?? (kind === 'cash' ? 100 : kind === 'weapon' ? 24 : 50));
      const ahead = Number(args[2] ?? 3);
      const m = player.motor.position;
      const yaw = player.motor.yaw;
      dropAt(kind, m.x + Math.sin(yaw) * ahead, m.y, m.z + Math.cos(yaw) * ahead, amount, weapon);
      return `Dropped ${kind}.`;
    },
  });
  commands.register({
    name: 'garage',
    usage: 'garage [safehouse] [model…]',
    help: 'Lists the garages, or fills one with cars (debug)',
    run: (args) => {
      if (args.length === 0)
        return [...garages.values()]
          .map((g) => `${g.id}: ${g.cars.map((c) => c.model).join(', ') || 'empty'}`)
          .join('\n');
      const g = garages.get(args[0] ?? '');
      if (!g) throw new CommandError(`No garage "${args[0] ?? ''}". Try: ${[...garages.keys()].join(', ')}`);
      for (const model of args.slice(1)) {
        const def = ALL_VEHICLES.find((v) => v.id === model);
        if (!def) throw new CommandError(`Unknown vehicle "${model}".`);
        g.store({ model, colour: def.colours[0] ?? 0 });
      }
      return `${g.id}: ${g.cars.map((c) => c.model).join(', ') || 'empty'}`;
    },
  });
  commands.register({
    name: 'outfit',
    usage: `outfit <${OUTFITS.map((o) => o.id || 'arrival').join('|')}>`,
    help: 'Puts on an outfit (and owns it)',
    run: (args) => {
      const id = args[0] === 'arrival' ? '' : (args[0] ?? '');
      if (!OUTFITS.some((o) => o.id === id)) throw new CommandError('Unknown outfit.');
      wear(id);
      return `Wearing ${OUTFITS.find((o) => o.id === id)?.name ?? id}.`;
    },
  });
  probes.register('economy', () => ({
    money: police.wallet.money,
    playTime: economy.playTime,
    shops: shops.map((s) => ({ id: s.def.id, kind: s.def.kind, x: s.x, y: s.y, z: s.z })),
    safehouses: safehouses.map((s) => ({
      id: s.def.id,
      door: { x: s.door.x, y: s.door.y, z: s.door.z },
      bay: s.bay ? { x: s.bay.x, y: s.bay.y, z: s.bay.z, yaw: s.bay.yaw } : null,
      garage: garages.get(s.def.id)?.cars.map((c) => ({ ...c })) ?? [],
    })),
    outfit: wardrobe.wearing,
    outfits: [...wardrobe.owned],
    pickups: pickups.pickups.map((p) => ({
      id: p.id,
      kind: p.kind,
      weapon: p.weapon,
      amount: p.amount,
      x: p.x,
      y: p.y,
      z: p.z,
      placed: p.placed,
      active: p.active,
    })),
    taken: { ...pickups.taken },
    stats: { ...stats.snapshot(), accuracy: stats.get('accuracy') },
    prompt: prompt.current,
    screen: host.current?.name ?? null,
    list: list.current ? { title: list.current.title, status: list.statusText } : null,
  }));
  return economy;
}
