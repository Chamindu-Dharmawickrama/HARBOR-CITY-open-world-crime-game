import * as THREE from 'three';
import { buildClipLibrary } from '../../characters/anim/clip-library';
import { NpcManager } from '../../characters/npc/npc-manager';
import { createCameraCollision } from '../../characters/player/physics-queries';
import { Rng } from '../../core/rng';
import { randomAppearance } from '../../characters/rig/appearance';
import { createCharacterMaterial } from '../../characters/rig/character-mesh';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { PARKING_RULES } from '../../content/parking';
import { ALL_VEHICLES, otherSuspension, VEHICLES } from '../../content/vehicles';
import { headingOf, standingOn, supportOf } from '../../core/attitude';
import { describeBinding } from '../../core/input/bindings';
import { clamp } from '../../core/math';
import { CommandError, numberArg, toggleArg } from '../../debug/command-registry';
import { Nearby } from '../../ai/nearby';
import type { StimulusBoard } from '../../ai/senses/stimulus';
import type { RenderSystem } from '../../ecs/scheduler';
import { PARTICLES, ParticleSystem } from '../../rendering/particles/particle-system';
import type { QualitySettings } from '../../rendering/quality';
import { dialMaxFor } from '../../ui/hud/gauge-scale';
import { VehicleHud, type VehicleHudState } from '../../ui/hud/vehicle-hud';
import { createVehicleMaterials, type VehicleMaterials } from '../../vehicles/body/vehicle-materials';
import { buildVehicleModel, vehicleModelCacheSize } from '../../vehicles/body/vehicle-mesh';
import { VehicleView } from '../../vehicles/body/vehicle-view';
import { VehicleDamage } from '../../vehicles/damage/vehicle-damage';
import { ParkedVehicles } from '../../vehicles/parked/parked-vehicles';
import { enterable, PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import { ExitSpots } from '../../vehicles/recovery/exit-spots';
import { rightable, troubleOf, VehicleRecovery } from '../../vehicles/recovery/vehicle-recovery';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { Road } from '../../vehicles/sim/road';
import type { WaterQuery } from '../../vehicles/sim/vehicle-sim';
import { seatDriver } from '../../vehicles/seats';
import { VehicleManager, type VehicleInstance } from '../../vehicles/vehicle-manager';
import type { ParkingSpot } from '../../world/gen/parking';
import { Onlooker } from '../../world/onlooker';
import type { Engine } from '../engine';
import type { PlayerHandle } from './player-setup';
import { setupStimuli } from './stimuli-setup';
import { VehicleTraces } from '../../vehicles/effects/vehicle-traces';
import { createVehicleWaterSystems } from './vehicle-water';

/** The `flip` command: local axis (x, z) and angle that lay a vehicle down. */
const FLIPS: Record<string, readonly [number, number, number]> = {
  roof: [0, 1, Math.PI],
  left: [0, 1, Math.PI / 2],
  right: [0, 1, -Math.PI / 2],
  nose: [1, 0, Math.PI / 2],
  tail: [1, 0, -Math.PI / 2],
};
const flipTurn = new THREE.Quaternion();
const flipLocal = new THREE.Quaternion();
const flipAxis = new THREE.Vector3();

export interface VehicleWorld {
  readonly manager: VehicleManager;
  /** What the wheels roll on, and how wet it is. */
  readonly road: Road;
  /** Shared vehicle materials (link them to the scene's weather and lamp uniforms). */
  readonly materials: VehicleMaterials;
  readonly npcs: NpcManager;
  /** What there is to see and hear on the street. */
  readonly stimuli: StimulusBoard;
  /** Who is near: people on foot and vehicles. */
  readonly nearby: Nearby;
  readonly damage: VehicleDamage;
  readonly parked: ParkedVehicles;
  /** Safe places to get out of a vehicle, however it lies. */
  readonly exits: ExitSpots;
  /** Puts overturned and stranded vehicles back on their wheels. */
  readonly recovery: VehicleRecovery;
  /** Tyre marks, dust, spray and sparks. */
  readonly traces: VehicleTraces;
  /** Shared particle pools (normal and additive). */
  readonly smoke: ParticleSystem;
  readonly glow: ParticleSystem;
}

/** Budget of parked vehicles per quality preset. */
function parkedBudget(quality: QualitySettings): number {
  return quality.name === 'low' ? 14 : quality.name === 'medium' ? 24 : 36;
}

/** Pieces of tyre marks that are kept (30 to 60 cm each), and the share of puffs and sparks shown, per quality preset. */
const TRACE_BUDGET = {
  low: { pieces: 1500, amount: 0.5 },
  medium: { pieces: 4000, amount: 0.8 },
  high: { pieces: 8000, amount: 1 },
} as const;

/** Vehicles, NPC drivers, damage/effects and parked cars (shared by the player and the bench). */
export function setupVehicles(
  engine: Engine,
  water: WaterQuery,
  spots: readonly ParkingSpot[],
  centre: () => { x: number; z: number },
  road: Road,
): VehicleWorld {
  const { gfx, physics, world, scheduler, bus, rngs, params } = engine;
  const clips = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
  const materials = createVehicleMaterials();
  const manager = new VehicleManager(physics, world, gfx.scene, materials, water, road);
  const exits = new ExitSpots(physics, water);
  const recovery = new VehicleRecovery(physics, manager, water, bus);
  const npcs = new NpcManager(physics, water, world, gfx.scene, clips, createCharacterMaterial());
  const onlooker = new Onlooker(gfx.camera, physics);
  npcs.onlooker = onlooker;
  recovery.onlooker = onlooker;
  const smoke = new ParticleSystem(1600, false, 'smoke');
  const glow = new ParticleSystem(1200, true, 'glow');
  gfx.scene.add(smoke.points, glow.points);
  engine.gfx.addWarmUp(() => warmUpShaders(engine, materials, smoke, glow));
  const damage = new VehicleDamage(physics, manager, gfx.scene, smoke, glow, bus, rngs.get('vehicleFx'));
  gfx.addWarmUp(() => damage.warmUp(gfx.camera.position));
  const { pieces, amount } = TRACE_BUDGET[gfx.settings.name];
  const traces = new VehicleTraces(
    physics,
    manager,
    road,
    gfx.camera,
    smoke,
    glow,
    rngs.get('vehicleTraces'),
    pieces,
    amount,
  );
  gfx.scene.add(traces.marks.mesh);
  gfx.addWarmUp(() => traces.warmUp());
  gfx.addWarmUp(() => npcs.warmUp(randomAppearance(new Rng('warmUp')), gfx.camera.position));
  const parked = new ParkedVehicles(
    spots,
    ALL_VEHICLES,
    PARKING_RULES,
    manager,
    physics,
    npcs,
    exits,
    params.seed,
    randomAppearance,
    {
      maxVehicles: parkedBudget(gfx.settings),
      spawnRadius: Math.min(140, gfx.settings.nearRing * 0.7),
      despawnRadius: Math.min(200, gfx.settings.nearRing * 0.95),
      solidRadius: gfx.settings.nearRing,
      minSpawnDistance: 45,
      onlooker,
    },
  );

  scheduler.addFixed(manager.createSnapshotSystem());
  scheduler.addFixed(npcs.createFixedSystem());
  scheduler.addFixed(recovery.createFixedSystem());
  scheduler.addFixed(manager.createFixedSystem());
  scheduler.addFixed(damage.createFixedSystem());
  scheduler.addFixed(traces.createFixedSystem());
  const waterFx = createVehicleWaterSystems(manager, npcs, smoke, bus, rngs.get('vehicleWater'));
  scheduler.addFixed(waterFx.fixed);
  scheduler.addRender(waterFx.render);
  scheduler.addRender(manager.createRenderSystem());
  scheduler.addRender(npcs.createRenderSystem());
  scheduler.addRender(damage.createRenderSystem(gfx.camera, () => gfx.drawingBufferSize.height));
  scheduler.addRender(traces.createRenderSystem());
  let cullTimer = 0;
  const parkedSystem: RenderSystem = {
    name: 'parkedVehicles',
    phase: 'ui',
    renderUpdate: (ctx) => {
      const c = centre();
      parked.update(c.x, c.z, ctx.frameSeconds);
      cullTimer -= ctx.frameSeconds;
      if (cullTimer <= 0) {
        cullTimer = 2;
        npcs.cull(c.x, c.z, 220);
      }
    },
  };
  scheduler.addRender(parkedSystem);
  engine.overlayLines.push(
    () =>
      `vehicles ${manager.vehicles.length} (parked ${parked.parkedCount})  npcs ${npcs.npcs.length}  models ${vehicleModelCacheSize()}  particles ${smoke.alive + glow.alive}  explosions ${damage.explosions}`,
  );
  const stimuli = setupStimuli(engine, npcs, manager);
  const nearby = new Nearby(npcs, manager);
  return {
    manager,
    road,
    materials,
    npcs,
    stimuli,
    nearby,
    damage,
    traces,
    parked,
    exits,
    recovery,
    smoke,
    glow,
  };
}

/**
 * Compiles every vehicle/particle shader variant up front (paint, see-through and far glass,
 * cracked glass, burnt, lights, just appearing, skinning, both particle blends) so the first parked car or explosion does not stall a
 * frame on shader compilation. A shader warm-up: returns the clean-up.
 */
function warmUpShaders(
  engine: Engine,
  materials: VehicleMaterials,
  smoke: ParticleSystem,
  glow: ParticleSystem,
): () => void {
  const { gfx } = engine;
  // Every model now: built when the first one of its kind drives up, it made that frame late.
  for (const d of ALL_VEHICLES) buildVehicleModel(d);
  const def = ALL_VEHICLES.find((d) => d.kind === 'car');
  if (!def) return () => undefined;
  const model = buildVehicleModel(def);
  const views = [0, 1, 2, 3, 4].map((i) => new VehicleView(model, def, materials, def.colours[0], i));
  views[0].setDetail(true);
  views[2].setDetail(true);
  views[2].setGlass('cracked');
  views[3].setBurnt();
  views[4].fadeIn();
  const at = gfx.camera.position;
  views.forEach((v, i) => {
    v.root.position.set(at.x + i * 6, at.y, at.z - 12);
    gfx.scene.add(v.root);
  });
  smoke.emit(at.x, at.y, at.z - 10, 0, 0, 0, PARTICLES.smoke);
  glow.emit(at.x, at.y, at.z - 10, 0, 0, 0, PARTICLES.fire);
  smoke.update(0, gfx.camera, 1);
  glow.update(0, gfx.camera, 1);
  return () => {
    for (const v of views) v.dispose();
    smoke.clear();
    glow.clear();
  };
}

/** The parts of a vehicle that are damaged each on its own. */
const PARTS = ['front', 'rear', 'left', 'right', 'roof'] as const;
const isPart = (word: string): word is (typeof PARTS)[number] => (PARTS as readonly string[]).includes(word);
/** The way a vehicle is pushed when it is hit there, in its own axes. */
const PUSHED = {
  front: [0, 0, -1],
  rear: [0, 0, 1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  roof: [0, -1, 0],
} as const;

/** The player's driving: controller, chase camera, HUD, explosion damage, debug commands, probes. */
export function setupDriving(
  engine: Engine,
  vw: VehicleWorld,
  handle: PlayerHandle,
): PlayerVehicleController {
  const { gfx, physics, scheduler, commands, probes, bus, input, root } = engine;
  const { player, presentation, camera } = handle;
  const { recovery, exits } = vw;
  const controller = new PlayerVehicleController(
    player,
    presentation,
    camera,
    vw.manager,
    recovery,
    exits,
    input,
    bus,
    gfx.camera,
    createCameraCollision(physics),
  );
  scheduler.addFixed({
    name: 'playerDriving',
    phase: 'gameplay',
    fixedUpdate: (ctx) => controller.fixedUpdate(ctx),
  });
  scheduler.addRender({
    name: 'vehicleCamera',
    phase: 'camera',
    // The debug fly camera takes the view from the chase camera too.
    renderUpdate: (ctx) => {
      if (!engine.flyCamera.enabled) controller.renderUpdate(ctx);
    },
  });

  // HUD.
  const hud = new VehicleHud(root);
  const state: VehicleHudState = {
    driving: false,
    speedKmh: 0,
    dialMaxKmh: 240,
    rev: 0,
    redlineRpm: 6000,
    gear: 1,
    automatic: true,
    assist: 0,
    handbrake: false,
    engine: 1,
    hot: false,
    tyre: false,
    lowFuel: false,
    tripKm: 0,
    hotwire: null,
    prompt: '',
    cover: 0,
  };
  /** Key name and what it does, e.g. "F  Enter Arbor Meridian" ('' when the action has no key). */
  const keyPrompt = (action: 'interact' | 'recover', text: string): string => {
    const key = input.getBindings()[action][0];
    return key ? `${describeBinding(key)}  ${text}` : '';
  };
  /** What to press at the wheel of a vehicle that lies on its roof or cannot move. */
  const troublePrompt = (v: VehicleInstance): string => {
    if (v.righting || !player.controlsEnabled) return '';
    const trouble = troubleOf(v);
    const out = keyPrompt('interact', 'Get out');
    if (trouble === null) return v.attitude !== 'wheels' && v.overturned > 0 && !rightable(v) ? out : '';
    const help = keyPrompt('recover', trouble === 'over' ? 'Back onto its wheels' : 'Free the vehicle');
    return [help, out].filter((s) => s !== '').join('  ·  ');
  };
  /** What is wrong with the vehicle, for its lamps; whatever is new is also said. */
  const readFaults = (v: VehicleInstance, isNew: boolean): void => {
    const { heat, fuel } = v.harm;
    const hot = heat > (state.hot ? 0.4 : 0.6);
    const tyre = v.sim instanceof RaycastVehicle && (v.sim.flats > 0 || !v.sim.complete);
    const lowFuel = fuel < 0.25;
    if (!isNew) {
      if (hot && !state.hot) hud.say('Engine overheating');
      if (tyre && !state.tyre)
        hud.say(v.sim instanceof RaycastVehicle && v.sim.complete ? 'Tyre burst' : 'Wheel lost');
      if (lowFuel && !state.lowFuel) hud.say('Losing fuel');
      if (fuel <= 0 && !empty) hud.say('Out of fuel');
    }
    state.hot = hot;
    state.tyre = tyre;
    state.lowFuel = lowFuel;
    empty = fuel <= 0;
  };
  let empty = false;
  let promptTimer = 0;
  // Trip meter: distance on the sim clock (render systems run while paused), reset per vehicle.
  let tripVehicle: VehicleInstance | null = null;
  let tripTime = 0;
  scheduler.addRender({
    name: 'vehicleHud',
    phase: 'ui',
    renderUpdate: (ctx) => {
      const v = controller.vehicle;
      const inside = controller.driving && v !== null;
      state.driving = inside;
      if (inside) {
        const t = v.sim.telemetry;
        const car = v.sim instanceof RaycastVehicle ? v.sim : null;
        state.speedKmh = Math.abs(t.forwardSpeed) * 3.6;
        state.dialMaxKmh = dialMaxFor(v.def.targets.topSpeedKmh[1]);
        state.redlineRpm = car ? v.def.engine.redlineRpm : 6000;
        state.rev = t.rpm / state.redlineRpm;
        state.gear = v.def.kind === 'boat' ? null : t.gear;
        state.automatic = car ? car.drivetrain.automatic : true;
        state.assist = Math.max(t.stability, t.traction);
        state.handbrake = v.sim.controls.handbrake;
        state.engine = v.engineHealth / v.def.durability;
        readFaults(v, v !== tripVehicle);
        if (v !== tripVehicle) {
          tripVehicle = v;
          state.tripKm = 0;
        } else state.tripKm += (t.speed * Math.max(0, ctx.time - tripTime)) / 1000;
        tripTime = ctx.time;
      } else tripVehicle = null;
      state.hotwire = controller.phase === 'hotwire' ? controller.hotwire : null;
      promptTimer -= ctx.frameSeconds;
      if (promptTimer <= 0) {
        promptTimer = 0.2;
        state.prompt = '';
        if (controller.phase === 'foot' && player.alive && !player.placing) {
          const p = player.motor.position;
          const near = vw.manager.nearest(p.x, p.y, p.z, 5, enterable);
          if (near) {
            const over = near.attitude !== 'wheels';
            const verb = near.occupant ? 'Carjack' : near.locked ? 'Break in' : 'Enter';
            state.prompt = keyPrompt(
              'interact',
              over ? `Flip ${near.def.name} back over` : `${verb} ${near.def.name}`,
            );
          }
        } else if (inside) state.prompt = troublePrompt(v);
      }
      state.cover = v?.righting?.cover ?? 0;
      hud.update(state, ctx.frameSeconds);
    },
  });
  bus.on('vehicle:entered', ({ model }) => {
    const def = ALL_VEHICLES.find((d) => d.id === model);
    if (def) hud.say(def.name);
  });
  // ---- debug commands ----------------------------------------------------------------------------
  const ids = ALL_VEHICLES.map((d) => d.id);
  const target = (args: readonly string[], index: number): VehicleInstance => {
    if (args[index]?.startsWith('#')) {
      const v = vw.manager.vehicles.find((x) => `#${x.id}` === args[index]);
      if (!v) throw new CommandError(`No vehicle ${args[index]}.`);
      return v;
    }
    if (args[index] === 'nearest' || !controller.vehicle) {
      const p = player.motor.position;
      const v = vw.manager.nearest(p.x, p.y, p.z, 60);
      if (!v) throw new CommandError('No vehicle nearby.');
      return v;
    }
    return controller.vehicle;
  };
  commands.register({
    name: 'spawncar',
    usage: `spawncar <${ids.join('|')}> [locked|driver|enter|parked]`,
    help: 'Spawn a vehicle in front of the player (enter: get straight in)',
    run: (args) => {
      const id = args[0];
      const def = ALL_VEHICLES.find((d) => d.id === id);
      if (!def) throw new CommandError(`Unknown vehicle. Options: ${ids.join(', ')}`);
      const p = player.motor.position;
      const yaw = player.motor.yaw;
      const ahead = 3 + def.length / 2;
      const x = p.x + Math.sin(yaw) * ahead;
      const z = p.z + Math.cos(yaw) * ahead;
      const boat = def.kind === 'boat';
      const y = boat ? -0.3 : p.y + 0.4;
      // Side-on with the driver's door facing the player (or, to get straight in, pointing the
      // way the player looks).
      const enter = args.includes('enter');
      const v = vw.manager.spawn(def, x, y, z, enter ? yaw : yaw + Math.PI / 2, {
        colour: def.colours[0],
        locked: args.includes('locked'),
        engineOn: args.includes('driver'),
      });
      v.persistent = !args.includes('parked');
      if (args.includes('driver')) {
        const npc = vw.npcs.spawn(randomAppearance(engine.rngs.get('spawned-drivers')), x, y + 1, z);
        seatDriver(v, npc);
      }
      if (args.includes('enter')) controller.enterImmediately(v);
      return `Spawned ${def.name} (#${v.id}).`;
    },
  });
  commands.register({
    name: 'clearcars',
    usage: 'clearcars',
    help: 'Remove every spawned (free) vehicle except the one you drive',
    run: () => {
      const doomed = vw.manager.vehicles.filter((v) => v.owner === 'free' && v !== controller.vehicle);
      for (const v of doomed) {
        if (v.occupant) vw.npcs.remove(v.occupant, 'cleared');
        v.occupant = null;
        vw.manager.remove(v);
      }
      return `Removed ${doomed.length} vehicle(s).`;
    },
  });
  commands.register({
    name: 'fix',
    usage: 'fix [nearest]',
    help: 'Repair the current (or nearest) vehicle',
    run: (args) => {
      const v = target(args, 0);
      vw.damage.repair(v);
      return `${v.def.name} repaired.`;
    },
  });
  commands.register({
    name: 'flip',
    usage: 'flip [roof|left|right|nose|tail] [nearest|#id]',
    help: 'Turn the current (or nearest) vehicle onto its roof, a side, its nose or its tail',
    run: (args) => {
      const v = target(args, 1);
      const lie = args[0] ?? 'roof';
      const turn = FLIPS[lie];
      if (!turn) throw new CommandError(`Unknown way to lie. Options: ${Object.keys(FLIPS).join(', ')}`);
      const t = v.sim.body.translation();
      recovery.cancel(v);
      standingOn(headingOf(v.sim.body.rotation()), 0, 1, 0, flipTurn);
      flipTurn.multiply(flipLocal.setFromAxisAngle(flipAxis.set(turn[0], 0, turn[1]), turn[2]));
      const lift = supportOf(flipTurn, v.def.width / 2, v.def.height / 2, v.def.length / 2);
      flipAxis.set(0, v.def.height / 2, 0).applyQuaternion(flipTurn);
      v.sim.body.setRotation(flipTurn, true);
      v.sim.body.setTranslation(
        { x: t.x - flipAxis.x, y: t.y + lift + 0.1 - flipAxis.y, z: t.z - flipAxis.z },
        true,
      );
      v.sim.settle();
      v.spawnGrace = 1;
      return `${v.def.name} on its ${lie}.`;
    },
  });
  commands.register({
    name: 'explode',
    usage: 'explode [nearest]',
    help: 'Blow up the current (or nearest) vehicle',
    run: (args) => {
      const v = target(args, 0);
      vw.damage.explode(v);
      return `${v.def.name} exploded.`;
    },
  });
  commands.register({
    name: 'vdamage',
    usage: 'vdamage <amount> [nearest]',
    help: 'Damage the engine of the current (or nearest) vehicle',
    run: (args) => {
      const v = target(args, 1);
      vw.damage.damage(v, numberArg(args, 0, 'amount'));
      return `${v.def.name}: engine ${Math.round(v.engineHealth)} / ${v.def.durability}.`;
    },
  });
  commands.register({
    name: 'harm',
    usage: `harm [${[...PARTS, 'flat', 'bend', 'lamps', 'coolant', 'fuel', 'door', 'bonnet', 'bumper'].join('|')}] [amount 0..1 | wheel 0..3] [0..1]`,
    help: 'What is wrong with the current (or nearest) vehicle; or damage one part of it',
    run: (args) => {
      const v = target(args, 3);
      const { harm, sim } = v;
      const part = args[0] ?? '';
      const wheel = (): RaycastVehicle['wheels'][number] => {
        const w =
          sim instanceof RaycastVehicle ? sim.wheels[args[1] ? numberArg(args, 1, 'wheel') : 0] : undefined;
        if (!w) throw new CommandError('It has no such wheel.');
        return w;
      };
      const amount = (index: number, or: number): number =>
        args[index] === undefined ? or : Math.min(1, Math.max(0, numberArg(args, index, 'amount')));
      if (isPart(part)) harm[part] = amount(1, 1);
      else if (part === 'flat') wheel().flat = amount(2, 1) > 0;
      else if (part === 'bend') wheel().bend = amount(2, 1);
      else if (part === 'coolant' || part === 'fuel') harm[part] = amount(1, 0);
      else if (part === 'lamps') {
        harm.lamps.fill(amount(1, 1) > 0 ? 1 : 0);
        v.view.setLamps(harm.lamps);
      } else if (part === 'door' || part === 'bonnet' || part === 'bumper') {
        if (!vw.damage.bend(v, part, amount(1, 1))) throw new CommandError(`It has no ${part}.`);
      } else if (part !== '') throw new CommandError('Unknown part.');
      const wheels = sim instanceof RaycastVehicle ? sim.wheels : [];
      return [
        `${v.def.name}: engine ${Math.round((100 * v.engineHealth) / v.def.durability)} %, power ${Math.round(100 * sim.enginePower)} %`,
        PARTS.map((p) => `${p} ${harm[p].toFixed(2)}`).join('  '),
        `coolant ${harm.coolant.toFixed(2)}  heat ${harm.heat.toFixed(2)}  fuel ${harm.fuel.toFixed(2)}  lamps broken ${harm.lamps.join('')}`,
        `wheels ${wheels.map((w) => (w.detached ? 'lost' : `${w.bend.toFixed(2)}${w.flat ? ' flat' : ''}`)).join(', ')}`,
      ].join('\n');
    },
  });
  commands.register({
    name: 'traces',
    usage: 'traces [on|off|clear]',
    help: 'Tyre marks, smoke, dust, spray and sparks: how many there are; stop them; wipe the marks away',
    run: ([word]) => {
      const { traces } = vw;
      if (word === 'on' || word === 'off') traces.enabled = traces.marks.mesh.visible = word === 'on';
      else if (word === 'clear') traces.clear();
      return JSON.stringify(traces.probe());
    },
  });
  commands.register({
    name: 'jolt',
    usage: `jolt <km/h> [${PARTS.join('|')}] [nearest|#id]`,
    help: 'The people in a vehicle feel a crash of this many km/h (the vehicle itself takes no harm)',
    run: (args) => {
      const kmh = numberArg(args, 0, 'km/h');
      const part = args[1] !== undefined && isPart(args[1]) ? args[1] : 'front';
      const v = target(args, 2);
      const { x, y, z } = v.sim.body.translation();
      const [nx, ny, nz] = PUSHED[part];
      const n = new THREE.Vector3(nx, ny, nz).applyQuaternion(v.view.root.quaternion);
      bus.emit('vehicle:impact', {
        ...{ vehicle: v.id, other: 'structure', otherId: -1, material: 'stone' },
        ...{ speed: kmh / 3.6, slide: 0, dv: kmh / 3.6, x, y, z, nx: n.x, ny: n.y, nz: n.z },
      });
      return `${v.def.name}: a blow of ${kmh} km/h.`;
    },
  });
  commands.register({
    name: 'siren',
    usage: 'siren [on|off]',
    help: 'Toggle the light bar of the current emergency vehicle',
    run: (args) => {
      const v = target(args, 1);
      if (!v.def.lightBar) throw new CommandError(`${v.def.name} has no light bar.`);
      v.siren = toggleArg(args, 0, v.siren);
      return `Siren ${v.siren ? 'on' : 'off'}.`;
    },
  });
  commands.register({
    name: 'viewcar',
    usage: 'viewcar [front|side|left|rear|top|<degrees>] [distance] [height]',
    help: 'Free camera at a three-quarter (or given) view of the nearest vehicle',
    run: (args) => {
      const p = player.motor.position;
      const v = vw.manager.nearest(p.x, p.y, p.z, 80);
      if (!v) throw new CommandError('No vehicle nearby.');
      const named: Record<string, number> = { front: 0.12, side: 0.5, left: -0.5, rear: 0.8, top: 0.3 };
      const view = args[0] ?? '';
      const angle =
        view in named
          ? Math.PI * (named[view] ?? 0)
          : view !== ''
            ? (numberArg(args, 0, 'view') * Math.PI) / 180
            : Math.PI * 0.22;
      const r = args[1] !== undefined ? numberArg(args, 1, 'distance') : v.def.length * 0.9 + 2.5;
      const h =
        args[2] !== undefined
          ? numberArg(args, 2, 'height')
          : view === 'top'
            ? r * 0.9
            : v.def.height * 0.9 + 0.6;
      const q = v.sim.body.rotation();
      const heading = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
      const t = v.sim.body.translation();
      const cx = t.x + Math.sin(heading + angle) * r;
      const cz = t.z + Math.cos(heading + angle) * r;
      if (!handle.flying()) commands.execute('fly on');
      engine.flyCamera.setPose(cx, t.y + h, cz, 0, 0);
      engine.flyCamera.lookAt(t.x, t.y + v.def.height * 0.45, t.z);
      return `Viewing ${v.def.name}.`;
    },
  });
  commands.register({
    name: 'gearbox',
    usage: 'gearbox [manual|auto]',
    help: 'Manual (E/Q to shift) or automatic gearbox for vehicles you drive',
    run: (args) => {
      const want = args[0];
      controller.manualGearbox = want === undefined ? !controller.manualGearbox : want === 'manual';
      const v = controller.vehicle;
      if (v && v.sim instanceof RaycastVehicle) v.sim.drivetrain.automatic = !controller.manualGearbox;
      return `Gearbox ${controller.manualGearbox ? 'manual (E up / Q down)' : 'automatic'}.`;
    },
  });
  const fitted = new Map(VEHICLES.map((def) => [def.id, def.suspension]));
  commands.register({
    name: 'bodymotion',
    usage: 'bodymotion [old|new|<degrees per g>]',
    help: 'Suspension of all road vehicles: the one before roadmap P3-02 or the new one; a number: how far the car you drive leans',
    run: (args) => {
      const want = args[0] ?? 'new';
      const lean = want === 'old' || want === 'new' ? null : numberArg(args, 0, 'lean');
      if (lean !== null && !(lean >= 0.5 && lean <= 10))
        throw new CommandError('Lean: 0.5 to 10 degrees per g.');
      const driven = controller.vehicle?.def;
      if (lean !== null && !driven) throw new CommandError('Get into a car first.');
      for (const def of lean === null ? VEHICLES : [driven!]) {
        const next = want === 'new' ? fitted.get(def.id) : otherSuspension(def.id, lean ?? 'old');
        if (!next) throw new CommandError(`${def.name} leans by itself.`);
        def.suspension = next;
      }
      for (const v of vw.manager.vehicles) if (v.sim instanceof RaycastVehicle) v.sim.refit();
      return lean === null ? `Suspension: ${want}.` : `${driven!.name} leans ${lean}° per g.`;
    },
  });
  let telemetry = false;
  commands.register({
    name: 'telemetry',
    usage: 'telemetry [on|off]',
    help: 'Vehicle telemetry in the debug overlay (F3)',
    run: (args) => {
      telemetry = toggleArg(args, 0, telemetry);
      return `Telemetry ${telemetry ? 'on' : 'off'}.`;
    },
  });
  engine.overlayLines.push(() => {
    const v = controller.vehicle;
    if (!telemetry || !v) return '';
    const t = v.sim.telemetry;
    const wheels =
      v.sim instanceof RaycastVehicle
        ? v.sim.wheels
            .map(
              (w) =>
                `${w.grounded ? 'G' : '-'}${(w.load / 1000).toFixed(1)}k κ${w.slipRatio.toFixed(2)} α${w.slipAngle.toFixed(2)} μ${w.roadGrip.toFixed(2)}`,
            )
            .join(' | ')
        : '';
    return `${v.def.name}  ${(t.forwardSpeed * 3.6).toFixed(0)} km/h  gear ${t.gear}  ${t.rpm.toFixed(0)} rpm  thr ${t.throttle.toFixed(2)} brk ${t.brake.toFixed(2)}  lat ${t.lateralG.toFixed(2)}g  long ${t.longitudinalG.toFixed(2)}g\n${wheels}`;
  });

  const water = vw.manager.water;
  /** Nearest point of open water around (x, z) with `clear` m of water all round (spiral search). */
  const openWaterNear = (x: number, z: number, clear: number): { x: number; z: number } | null => {
    const wet = (px: number, pz: number): boolean => {
      if (!water.isWater(px, pz)) return false;
      for (let a = 0; a < 8; a++) {
        const t = (a / 8) * Math.PI * 2;
        if (!water.isWater(px + Math.cos(t) * clear, pz + Math.sin(t) * clear)) return false;
      }
      return true;
    };
    for (let r = 0; r <= 1500; r += 10) {
      const steps = Math.max(1, Math.round((2 * Math.PI * r) / 12));
      for (let i = 0; i < steps; i++) {
        const t = (i / steps) * Math.PI * 2;
        const px = x + Math.cos(t) * r;
        const pz = z + Math.sin(t) * r;
        if (wet(px, pz)) return { x: px, z: pz };
      }
    }
    return null;
  };
  commands.register({
    name: 'dunk',
    usage: `dunk [${ids.filter((id) => ALL_VEHICLES.find((d) => d.id === id)?.kind !== 'boat').join('|')}] [speed]`,
    help: 'Drop the current (or a new) car with the player at the wheel into the nearest open water',
    run: (args) => {
      const p = player.motor.position;
      const at = openWaterNear(p.x, p.z, 16);
      if (!at) throw new CommandError('No open water nearby.');
      const speed = clamp(numberArg(args, 1, 'speed', 3), 0, 40);
      let v = controller.driving ? controller.vehicle : null;
      if (v && v.def.kind === 'boat') throw new CommandError('Boats float: get out first.');
      if (!v) {
        const id = args[0] ?? 'meridian';
        const def = ALL_VEHICLES.find((d) => d.id === id && d.kind !== 'boat');
        if (!def) throw new CommandError(`Unknown car or bike. Options: ${ids.join(', ')}`);
        v = vw.manager.spawn(def, at.x, 2, at.z, 0, {
          colour: def.colours[0],
          locked: false,
          engineOn: true,
        });
        v.persistent = true;
        controller.enterImmediately(v);
      }
      const yaw = Math.atan2(at.x - p.x, at.z - p.z);
      v.sim.teleport(at.x, 2, at.z, yaw);
      v.sim.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
      v.sim.engineOn = true;
      return `${v.def.name} into the water at ${at.x.toFixed(0)} ${at.z.toFixed(0)} (${speed} m/s).`;
    },
  });
  probes.register('traces', () => vw.traces.probe());
  probes.register('water', () => {
    const v = controller.vehicle;
    const w = v?.sim.water;
    return {
      player: {
        breath: player.vitals.breath,
        maxBreath: player.vitals.maxBreath,
        headUnderwater: player.headUnderwater,
        seatSubmerged: player.seatSubmerged,
        seated: player.seated,
        swimming: player.motor.mode === 'swim',
        dead: player.dead,
        cause: player.deathCause,
        y: player.motor.position.y,
      },
      vehicle: w
        ? {
            id: v.id,
            model: v.def.id,
            y: v.sim.body.translation().y,
            submerged: w.submerged,
            flooded: w.flooded,
            cabinUnder: w.cabinUnder,
            drowned: w.drowned,
            engineOn: v.sim.engineOn,
            entries: w.entries,
          }
        : null,
      phase: controller.phase,
    };
  });

  probes.register('vehicle', () => {
    const v = controller.vehicle;
    const base = {
      phase: controller.phase,
      entries: controller.entries,
      hotwire: controller.hotwire,
      chase: controller.chase.mode,
    };
    if (!v) return { ...base, id: null };
    const t = v.sim.body.translation();
    return {
      ...base,
      id: v.id,
      model: v.def.id,
      kind: v.def.kind,
      x: t.x,
      y: t.y,
      z: t.z,
      speedKmh: v.sim.telemetry.forwardSpeed * 3.6,
      gear: v.sim.telemetry.gear,
      rpm: v.sim.telemetry.rpm,
      engineOn: v.sim.engineOn,
      engineHealth: v.engineHealth,
      colour: v.colour,
      flats: v.sim instanceof RaycastVehicle ? v.sim.wheels.filter((w) => w.flat).length : 0,
      onFire: v.onFire,
      wrecked: v.wrecked,
      glass: v.view.glass,
      locked: v.locked,
      siren: v.siren,
      detachedWheels: v.sim instanceof RaycastVehicle ? v.sim.wheels.filter((w) => w.detached).length : 0,
      dented: v.view.dented,
      parts: v.view.parts.map(({ bent, lost }, i) => ({ kind: v.view.model.parts[i].kind, bent, lost })),
      harm: { ...v.harm, lamps: [...v.harm.lamps], tyres: [...v.harm.tyres] },
      enginePower: v.sim.enginePower,
      bends: v.sim instanceof RaycastVehicle ? v.sim.wheels.map((w) => w.bend) : [],
      attitude: v.attitude,
      overturned: v.overturned,
      stuck: v.stuck,
      trouble: troubleOf(v),
      righting: v.righting?.kind ?? null,
      cameraBlocked: controller.chase.blocked,
      // Grip of the road under it (1: dry asphalt), and per wheel.
      roadGrip: v.sim instanceof RaycastVehicle ? v.sim.roadGrip : 1,
      wheelGrip: v.sim instanceof RaycastVehicle ? v.sim.wheels.map((w) => w.roadGrip) : [],
    };
  });
  probes.register('vehicles', () => {
    const p = player.motor.position;
    const list = vw.manager.vehicles
      .map((v) => {
        const t = v.sim.body.translation();
        return {
          id: v.id,
          model: v.def.id,
          x: t.x,
          y: t.y,
          z: t.z,
          d: Math.hypot(t.x - p.x, t.z - p.z),
          driver: v.driver,
          locked: v.locked,
          occupied: v.occupant !== null,
          occupant: v.occupant && {
            health: v.occupant.health,
            awake: v.occupant.awake,
            limp: v.occupant.injury.limp,
          },
          wrecked: v.wrecked,
          onFire: v.onFire,
          engineHealth: v.engineHealth,
          sleeping: v.sim.body.isSleeping(),
          attitude: v.attitude,
          overturned: v.overturned,
          righting: v.righting?.kind ?? null,
          engineOn: v.sim.engineOn,
          gear: v.sim.telemetry.gear,
          rpm: v.sim.telemetry.rpm,
          throttle: v.sim.telemetry.throttle,
          speed: v.sim.telemetry.speed,
          // Fastest-spinning wheel (rad/s): a held vehicle's wheels stand still.
          wheelSpin:
            v.sim instanceof RaycastVehicle ? Math.max(0, ...v.sim.wheels.map((w) => Math.abs(w.omega))) : 0,
        };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, 30);
    return {
      count: vw.manager.vehicles.length,
      models: vehicleModelCacheSize(),
      parked: vw.parked.parkedCount,
      npcs: vw.npcs.npcs.length,
      fleeing: vw.npcs.npcs.filter((n) => n.state === 'flee' || n.state === 'stumble').length,
      explosions: vw.damage.explosions,
      looseWheels: vw.damage.looseWheelCount,
      looseParts: vw.damage.loosePartCount,
      ownShapes: vw.manager.vehicles.filter((v) => v.view.hasOwnShape).length,
      righted: { ...recovery.counters },
      list,
    };
  });
  return controller;
}
