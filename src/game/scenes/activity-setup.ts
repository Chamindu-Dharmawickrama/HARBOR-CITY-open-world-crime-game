import * as THREE from 'three';
import {
  EXPORT_CRANE,
  EXPORT_VALUES,
  MAYHEM_SPOTS,
  RACE_TRACKS,
  STASH_REWARDS,
} from '../../content/activities';
import { ALL_VEHICLES } from '../../content/vehicles';
import { weaponById } from '../../content/weapons';
import { CommandError, numberArg } from '../../debug/command-registry';
import { colourName, EXPORT, ExportBoard, type ExportModel } from '../../economy/export-board';
import {
  placeStashes,
  STASHES,
  stashCount,
  stashFound,
  stashMilestone,
  stashUnlocks,
  withStash,
  type StashSpot,
} from '../../economy/stashes';
import { courierRound, dropsFor } from '../../missions/activities/courier';
import type { JobCity, JobPlan } from '../../missions/activities/job-city';
import {
  MAYHEM,
  mayhemJob,
  mayhemMedal,
  MEDAL_NAMES,
  type MayhemDef,
} from '../../missions/activities/mayhem';
import { buildTrack, racePrize, raceJob, trackPlaces, type BuiltTrack } from '../../missions/activities/race';
import { fareTip, streakBonus, taxiFare } from '../../missions/activities/taxi';
import { vigilanteCall } from '../../missions/activities/vigilante';
import type { MissionPlace } from '../../missions/mission-world';
import { resolvePlaces } from '../../missions/places';
import { PlacePrompt } from '../../ui/hud/place-prompt';
import { ordinal } from './mission-setup';
import type { VehicleInstance } from '../../vehicles/vehicle-manager';
import type { CityModel } from '../../world/gen/city-layout';
import type { ParkingSpot } from '../../world/gen/parking';
import type { CityDef, DistrictId } from '../../world/gen/types';
import type { Engine } from '../engine';
import type { CombatHandle } from './combat-setup';
import { markerMaterials, placeMarker, type EconomyHandle } from './economy-setup';
import type { MissionHandle } from './mission-setup';
import type { PlayerHandle } from './player-setup';
import type { PoliceHandle } from './police-setup';
import type { VehicleWorld } from './vehicle-setup';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';

export type ActivityKind = 'taxi' | 'courier' | 'vigilante' | 'race' | 'mayhem';
export type ActivityBlip = 'race' | 'mayhem' | 'export';

/** Saved side progress (the `progress` part of a save). */
export interface ActivityProgress {
  readonly stashes: readonly number[];
  readonly activities: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export interface ActivityHandle {
  /** Blips for the maps: race starts, Mayhem markers, the export crane. */
  blips(add: (kind: ActivityBlip, x: number, z: number) => void): void;
  capture(): { stashes: number[]; activities: Record<string, Record<string, number>> };
  restore(progress: ActivityProgress): void;
}

export interface ActivityDeps {
  readonly model: CityModel;
  readonly city: CityDef;
  readonly parking: readonly ParkingSpot[];
  readonly vw: VehicleWorld;
  readonly handle: PlayerHandle;
  readonly driving: PlayerVehicleController;
  readonly combat: CombatHandle;
  readonly police: PoliceHandle;
  readonly missions: MissionHandle;
  readonly economy: EconomyHandle;
}

const ACT = {
  /** Start a race or Mayhem this close to its marker (m). */
  markerReach: 15,
  /** The export crane takes a car stopped this close (m) and this slow (m/s). */
  craneReach: 8,
  craneSpeed: 1.5,
  /** The board is shown on approaching the crane (m). */
  boardReach: 45,
  /** Stashes show within this distance (m). */
  stashShow: 120,
  /** In a vehicle the stash radius is larger (drive over it). */
  stashVehicle: 2.8,
  stashHeight: 2.5,
  /** Job prompts only while (nearly) stopped (m/s). */
  promptSpeed: 4,
  resultCard: 5,
} as const;

interface Session {
  readonly kind: ActivityKind;
  /** Level (courier, vigilante) or fares in a row (taxi). */
  level: number;
  count: number;
  earned: number;
  /** Seconds left on the step clock, sampled while it runs (tips, medals). */
  timeLeft: number;
  limit: number;
  track: BuiltTrack | null;
  spot: MayhemDef | null;
  /** The last job's id (probe), and its reward (paid by the runner on a pass). */
  job: string;
  lastReward: number;
}

const NAMES: Readonly<Record<ActivityKind, string>> = {
  taxi: 'Fare Game',
  courier: 'Rush Delivery',
  vigilante: 'Night Watch',
  race: 'Street race',
  mayhem: 'Mayhem',
};

function clockText(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/**
 * Side activities in the city: the job key starts Fare Game in a cab, Rush Delivery in a courier
 * van, Night Watch in a police car, a street race at its start marker, a Mayhem challenge at its
 * marker (and quits a running job). Jobs are generated missions run by the mission runner; this
 * keeps the session (level, streak, earnings), pays tips, prizes and medals, and keeps records.
 * Also the Stashes (crates tucked away around the city; weapons wait at safehouses at milestones) and the Export
 * Board at the dock crane. Records and found Stashes are saved with the game.
 */
export function setupActivities(engine: Engine, deps: ActivityDeps): ActivityHandle {
  const { gfx, scheduler, commands, probes, bus, input, root, params } = engine;
  const { model, city, parking, vw, handle, driving, combat, police, missions, economy } = deps;
  const { player } = handle;
  const runner = missions.runner;
  const stats = economy.stats;
  const rng = engine.rngs.get('activities');
  const names = new Map<DistrictId, string>(city.districts.map((d) => [d.id, d.name]));
  const jobCity: JobCity = {
    layout: model.layout,
    net: police.router.net,
    parking,
    terrain: model.terrain,
    router: police.router,
    districtName: (id) => names.get(id) ?? 'Harbor City',
  };

  // ---- places ----------------------------------------------------------------------------------------
  const tracks: BuiltTrack[] = [];
  for (const t of RACE_TRACKS) {
    const built = buildTrack(t, jobCity);
    if (built) tracks.push(built);
  }
  const resolved = resolvePlaces(
    [
      ...MAYHEM_SPOTS.map((s) => ({
        id: `mayhem-${s.id}`,
        name: s.name,
        district: s.district,
        kind: s.kind === 'crew' ? ('sidewalk' as const) : ('lane' as const),
        near: s.near,
      })),
      EXPORT_CRANE,
    ],
    jobCity,
  );
  const mayhemPlaces = new Map<string, MissionPlace>();
  for (const s of MAYHEM_SPOTS) {
    const p = resolved.places.get(`mayhem-${s.id}`);
    if (p) mayhemPlaces.set(s.id, p);
  }
  const crane = resolved.places.get(EXPORT_CRANE.id) ?? null;
  const stashes: StashSpot[] = placeStashes(model, params.seed);
  const exportModels: ExportModel[] = EXPORT_VALUES.flatMap((e) => {
    const def = ALL_VEHICLES.find((v) => v.id === e.model);
    return def ? [{ id: def.id, value: e.value, colours: def.colours }] : [];
  });
  const board = new ExportBoard(exportModels, params.seed);
  const modelName = (id: string): string => ALL_VEHICLES.find((v) => v.id === id)?.name ?? id;

  // ---- records -----------------------------------------------------------------------------------------
  let found: number[] = [];
  const records: Record<string, Record<string, number>> = {};
  const record = (activity: string, key: string): number => records[activity]?.[key] ?? 0;
  const setRecord = (activity: string, key: string, value: number): void => {
    (records[activity] ??= {})[key] = value;
  };
  const higher = (activity: string, key: string, value: number): boolean => {
    if (value <= record(activity, key)) return false;
    setRecord(activity, key, value);
    return true;
  };
  /** Lower is better (times); 0 = no record yet. */
  const lower = (activity: string, key: string, value: number): boolean => {
    const r = record(activity, key);
    if (r > 0 && value >= r) return false;
    setRecord(activity, key, value);
    return true;
  };

  // ---- sessions ---------------------------------------------------------------------------------------
  let session: Session | null = null;
  const pay = (amount: number, reason: string): void => {
    if (amount <= 0 || !session) return;
    police.pay(amount, reason);
    session.earned += amount;
  };
  const playerXZ = (): { x: number; z: number } => {
    const v = driving.vehicle;
    const p = v ? v.sim.body.translation() : player.motor.position;
    return { x: p.x, z: p.z };
  };

  const finish = (title: string, sub: string, tone: 'passed' | 'failed'): void => {
    missions.banner(title, sub, tone, ACT.resultCard);
    session = null;
  };

  const plan = (s: Session): JobPlan | null => {
    const at = playerXZ();
    switch (s.kind) {
      case 'taxi':
        return taxiFare(jobCity, rng, at.x, at.z, s.count + 1);
      case 'courier':
        return courierRound(jobCity, rng, at.x, at.z, s.level);
      case 'vigilante':
        return vigilanteCall(jobCity, rng, at.x, at.z, s.level);
      case 'race':
        return s.track ? { def: raceJob(s.track), places: trackPlaces(s.track) } : null;
      case 'mayhem': {
        const place = s.spot ? mayhemPlaces.get(s.spot.id) : undefined;
        return s.spot && place ? { def: mayhemJob(s.spot, place.id), places: [place] } : null;
      }
    }
  };

  const next = (s: Session): boolean => {
    const job = plan(s);
    if (!job) {
      finish(NAMES[s.kind].toUpperCase(), 'No work around here right now.', 'failed');
      return false;
    }
    s.timeLeft = 0;
    s.limit = 0;
    s.job = job.def.id;
    const started = missions.runJob({
      def: job.def,
      places: job.places,
      done: (passed, reason) => ended(s, passed, reason),
    });
    if (!started) session = null;
    return started;
  };

  /** A job of the session is over: pay, keep records, go on (or end the session). */
  const ended = (s: Session, passed: boolean, reason: string): void => {
    if (session !== s) return;
    // What the runner paid: the reward on a pass, bonuses (parcels) as they came.
    s.earned += runner.bonuses + (passed ? s.lastReward : 0);
    const earned = (): string => `Earned ${s.earned}`;
    switch (s.kind) {
      case 'taxi': {
        if (!passed) {
          higher('taxi', 'bestStreak', s.count);
          finish(
            'SHIFT OVER',
            `${reason} ${s.count} fare${s.count === 1 ? '' : 's'} · ${earned()}`,
            'failed',
          );
          return;
        }
        s.count++;
        stats.add('faresCompleted');
        const fare = s.lastReward;
        const tipAmount = s.limit > 0 ? fareTip(fare, s.limit, s.timeLeft) : 0;
        pay(tipAmount, 'tip');
        const streak = streakBonus(s.count);
        pay(streak, 'streak');
        setRecord('taxi', 'fares', record('taxi', 'fares') + 1);
        higher('taxi', 'bestStreak', s.count);
        missions.notify(
          `Fare ${s.count}: ${fare}${tipAmount > 0 ? ` + $${tipAmount} tip` : ''}${streak > 0 ? ` · ${s.count} in a row: +$${streak}` : ''}`,
          5,
        );
        next(s);
        return;
      }
      case 'courier': {
        if (!passed) {
          higher('courier', 'bestLevel', s.level - 1);
          finish('ROUND OVER', `${reason} Level ${s.level - 1} cleared · ${earned()}`, 'failed');
          return;
        }
        stats.add('parcelsDelivered', dropsFor(s.level));
        higher('courier', 'bestLevel', s.level);
        missions.notify(`Round ${s.level} done. Next round: ${dropsFor(s.level + 1)} parcels.`, 5);
        s.level++;
        next(s);
        return;
      }
      case 'vigilante': {
        if (!passed) {
          higher('vigilante', 'bestLevel', s.level - 1);
          finish('WATCH OVER', `${reason} Level ${s.level - 1} · ${earned()}`, 'failed');
          return;
        }
        stats.add('suspectsStopped');
        higher('vigilante', 'bestLevel', s.level);
        missions.notify(`Suspect stopped. Level ${s.level + 1}: the next one is faster.`, 5);
        s.level++;
        next(s);
        return;
      }
      case 'race': {
        const track = s.track;
        if (!track) return;
        if (!passed) {
          finish(track.def.name.toUpperCase(), reason, 'failed');
          return;
        }
        const position = Math.max(1, runner.raceResult);
        const time = runner.raceTime;
        const prize = racePrize(position);
        pay(prize, 'race');
        if (position === 1) stats.add('racesWon');
        const recordTime = lower('race', track.def.id, Math.round(time * 10) / 10);
        const bestPos = record('race', `${track.def.id}Pos`);
        if (bestPos === 0 || position < bestPos) setRecord('race', `${track.def.id}Pos`, position);
        finish(
          `${ordinal(position).toUpperCase()} PLACE`,
          `${clockText(time)}${recordTime ? ' · new best' : ''}${prize > 0 ? ` · +$${prize}` : ''}`,
          position <= 3 ? 'passed' : 'failed',
        );
        return;
      }
      case 'mayhem': {
        const spot = s.spot;
        if (!spot) return;
        const medal = mayhemMedal(passed, s.timeLeft, spot.time);
        if (medal === 0) {
          finish(`MAYHEM: ${spot.name.toUpperCase()}`, reason, 'failed');
          return;
        }
        pay(MAYHEM.prizes[medal], 'mayhem');
        stats.add('mayhemCleared');
        higher('mayhem', spot.id, medal);
        finish(
          `${MEDAL_NAMES[medal].toUpperCase()} MEDAL`,
          `${spot.name} · ${clockText(s.timeLeft)} left · +$${MAYHEM.prizes[medal]}`,
          'passed',
        );
        return;
      }
    }
  };

  const begin = (kind: ActivityKind, extra: { track?: BuiltTrack; spot?: MayhemDef } = {}): string => {
    if (session) return 'A job is already on.';
    if (missions.busy()) return 'Not during a mission.';
    if (police.wanted.level > 0) return 'Lose the heat first.';
    const s: Session = {
      kind,
      level: 1,
      count: 0,
      earned: 0,
      timeLeft: 0,
      limit: 0,
      track: extra.track ?? null,
      spot: extra.spot ?? null,
      job: '',
      lastReward: 0,
    };
    session = s;
    if (!next(s)) return 'No job could start here.';
    missions.notify(missions.keys(`${NAMES[kind]}: {job} to quit.`), 5);
    return '';
  };

  // ---- what the job key does where the player is ---------------------------------------------------------
  const nearestTrack = (x: number, z: number): BuiltTrack | null => {
    for (const t of tracks) if (Math.hypot(t.grid.x - x, t.grid.z - z) <= ACT.markerReach) return t;
    return null;
  };
  const nearestMayhem = (x: number, z: number): MayhemDef | null => {
    for (const s of MAYHEM_SPOTS) {
      const p = mayhemPlaces.get(s.id);
      if (p && Math.hypot(p.x - x, p.z - z) <= ACT.markerReach) return s;
    }
    return null;
  };
  const vehicleJob = (v: VehicleInstance): ActivityKind | null => {
    if (v.def.kind === 'boat') return null;
    if (v.def.id === 'cab') return 'taxi';
    if (v.def.id === 'courier') return 'courier';
    if (v.def.livery === 'police') return 'vigilante';
    return null;
  };
  /** What pressing the job key would start here (or null), and its prompt. */
  const offer = (): { start: () => string; text: string } | null => {
    const at = playerXZ();
    const v = driving.vehicle;
    const mayhem = nearestMayhem(at.x, at.z);
    if (mayhem) {
      const medal = record('mayhem', mayhem.id);
      return {
        start: () => begin('mayhem', { spot: mayhem }),
        text: `Mayhem: ${mayhem.name}${medal > 0 ? ` · best ${MEDAL_NAMES[medal]}` : ''}`,
      };
    }
    const track = nearestTrack(at.x, at.z);
    if (track) {
      const best = record('race', track.def.id);
      if (!v) return { start: () => 'Bring a car.', text: `${track.def.name} (bring a car)` };
      return {
        start: () => begin('race', { track }),
        text: `Race: ${track.def.name}${best > 0 ? ` · best ${clockText(best)}` : ''}`,
      };
    }
    if (v && driving.driving) {
      const kind = vehicleJob(v);
      if (kind) return { start: () => begin(kind), text: NAMES[kind] };
    }
    return null;
  };

  // ---- markers -----------------------------------------------------------------------------------------
  const markerRoot = new THREE.Group();
  markerRoot.name = 'activityMarkers';
  gfx.scene.add(markerRoot);
  const raceMats = markerMaterials(0xf2d14c);
  const mayhemMats = markerMaterials(0xff5c8a);
  const craneMats = markerMaterials(0x9ad1ff);
  for (const t of tracks) markerRoot.add(placeMarker(t.grid, 4, 18, raceMats));
  for (const p of mayhemPlaces.values()) markerRoot.add(placeMarker(p, 2.2, 14, mayhemMats));
  if (crane) markerRoot.add(placeMarker(crane, ACT.craneReach * 0.6, 24, craneMats));

  // Stashes: small glowing crates, only the unfound ones near the player.
  const crate = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.55, 0.42, 0.55),
    new THREE.MeshStandardMaterial({
      color: 0x3a5f2c,
      emissive: 0x8fd16a,
      emissiveIntensity: 0.55,
      roughness: 0.7,
    }),
    stashes.length,
  );
  crate.name = 'stashes';
  crate.frustumCulled = false;
  crate.castShadow = false;
  gfx.scene.add(crate);
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const hidden = new THREE.Vector3(0, 0, 0);

  const prompt = new PlacePrompt(root);
  let boardShown = false;
  let craneRefused = false;

  // ---- fixed: job key, prompts, step clocks, stashes, the crane --------------------------------------------
  scheduler.addFixed({
    name: 'activities',
    phase: 'gameplay',
    fixedUpdate: () => {
      const s = session;
      // Clocks of the running job (tips and medals use the time left).
      if (s && missions.job() && runner.running) {
        const id = runner.step?.id;
        const timer = runner.objective.timer;
        if ((id === 'drop' || id === 'mayhem') && timer !== null) {
          s.timeLeft = timer;
          if (s.limit === 0) s.limit = timer;
        }
        if (runner.def) s.lastReward = runner.def.reward;
      }
      let text = '';
      const busy = missions.busy() || !player.alive || player.cuffed || player.placing;
      if (input.pressed('job')) {
        input.consume('job');
        if (s && missions.job()) missions.stopJob('You quit.');
        else if (!busy) {
          const o = offer();
          const why = o ? o.start() : 'No job here. Try a cab, a courier van or a police car.';
          if (why) missions.notify(why, 3);
        }
      }
      if (!s && !busy) {
        const v = driving.vehicle;
        const slow = !v || Math.abs(v.sim.speed) < ACT.promptSpeed;
        const o = slow ? offer() : null;
        if (o) text = missions.keys(`{job}  ${o.text}`);
      }
      prompt.set(text);
      stepStashes();
      stepCrane(busy);
    },
  });

  const stepStashes = (): void => {
    if (!player.alive) return;
    const v = driving.vehicle;
    const p = v ? v.sim.body.translation() : player.motor.position;
    const reach = v ? ACT.stashVehicle : STASHES.radius;
    for (const st of stashes) {
      if (stashFound(found, st.index)) continue;
      if (Math.abs(st.x - p.x) > reach || Math.abs(st.z - p.z) > reach) continue;
      if (Math.hypot(st.x - p.x, st.z - p.z) > reach || Math.abs(st.y - p.y) > ACT.stashHeight) continue;
      collectStash(st.index);
    }
  };

  const collectStash = (index: number): void => {
    if (stashFound(found, index)) return;
    found = withStash(found, index);
    const n = stashCount(found, stashes.length);
    police.pay(STASHES.cash, 'stash');
    stats.add('stashesFound');
    bus.emit('stash:found', { index, found: n, total: stashes.length });
    const reward = stashMilestone(STASH_REWARDS, n);
    if (reward) {
      const w = weaponById(reward.weapon);
      missions.banner(
        `STASH ${n} OF ${stashes.length}`,
        `${w?.name ?? reward.weapon} now waits at every safehouse`,
        'passed',
        5,
      );
    } else missions.notify(`Stash ${n} of ${stashes.length}: +$${STASHES.cash}`, 3);
  };

  const stepCrane = (busy: boolean): void => {
    if (!crane) return;
    const v = driving.vehicle;
    const at = playerXZ();
    const d = Math.hypot(crane.x - at.x, crane.z - at.z);
    if (d > ACT.boardReach) {
      boardShown = false;
      craneRefused = false;
      return;
    }
    if (!boardShown && !busy && !session) {
      boardShown = true;
      missions.notify(`Export Board: ${boardText()}`, 8);
    }
    if (
      !v ||
      !driving.driving ||
      d > ACT.craneReach ||
      Math.abs(v.sim.speed) > ACT.craneSpeed ||
      busy ||
      session
    )
      return;
    const why = exportRefusal(v);
    if (why) {
      if (!craneRefused) missions.notify(why, 4);
      craneRefused = true;
      return;
    }
    const i = board.match(v.def.id, v.colour);
    const payout = board.deliver(i);
    driving.forceExit();
    vw.manager.remove(v);
    police.pay(payout, 'export');
    stats.add('exportsDelivered');
    setRecord('export', 'round', board.round);
    setRecord('export', 'mask', board.doneMask);
    setRecord('export', 'delivered', board.delivered);
    missions.notify(`Exported a ${modelName(v.def.id)}: +$${payout}. ${boardText()}`, 6);
  };

  const exportRefusal = (v: VehicleInstance): string => {
    if (police.wanted.level > 0) return 'Not with the police on you.';
    if (v.owner === 'mission') return 'That car is needed elsewhere.';
    if (v.engineHealth / v.def.durability < EXPORT.minHealth || v.wrecked)
      return 'The crane does not take wrecks.';
    if (board.match(v.def.id, v.colour) < 0)
      return `The Export Board does not want a ${colourName(v.colour)} ${modelName(v.def.id)}.`;
    return '';
  };

  const boardText = (): string =>
    board.wants
      .filter((w) => !w.done)
      .map((w) => `${w.colour !== null ? `${colourName(w.colour)} ` : ''}${modelName(w.model)} $${w.payout}`)
      .join(' · ');

  // Weapons from Stashes wait at every safehouse: topped up when the door is opened.
  bus.on('menu:opened', ({ menu }) => {
    if (menu !== 'safehouse') return;
    const inv = combat.player.inventory;
    for (const r of stashUnlocks(STASH_REWARDS, stashCount(found, stashes.length))) {
      const def = weaponById(r.weapon);
      if (!def) continue;
      const have = inv.get(def.id) ? inv.reserve(def.ammo) : 0;
      if (have < r.ammo) combat.player.give(def, r.ammo - have, false);
    }
  });

  // ---- render: stash crates ---------------------------------------------------------------------------
  const camera = gfx.camera;
  scheduler.addRender({
    name: 'activityProps',
    phase: 'render',
    renderUpdate: (ctx) => {
      const t = ctx.time;
      const c = camera.position;
      for (const st of stashes) {
        const show = !stashFound(found, st.index) && Math.hypot(st.x - c.x, st.z - c.z) < ACT.stashShow;
        if (show) {
          pos.set(st.x, st.y + 0.45 + Math.sin(t * 2 + st.index) * 0.08, st.z);
          quat.setFromAxisAngle(up, t * 0.8 + st.index);
          scale.set(1, 1, 1);
          matrix.compose(pos, quat, scale);
        } else matrix.compose(hidden, quat.identity(), hidden);
        crate.setMatrixAt(st.index, matrix);
      }
      crate.instanceMatrix.needsUpdate = true;
      markerRoot.visible = !missions.busy();
    },
  });

  // ---- debug ---------------------------------------------------------------------------------------------
  const stashTarget = (arg: string | undefined): StashSpot => {
    const i = numberArg([arg ?? ''], 0, 'index');
    const st = stashes[i];
    if (!st) throw new CommandError(`No stash ${i} (0..${stashes.length - 1}).`);
    return st;
  };
  commands.register({
    name: 'job',
    usage: 'job <taxi|courier|vigilante|race <id>|mayhem <id>|stop|status>',
    help: 'Start or stop a side activity (the job key does this in play)',
    run: (args) => {
      const kind = args[0] ?? 'status';
      if (kind === 'stop') {
        if (!session) return 'No job is on.';
        missions.stopJob('Stopped from the console.');
        return 'Stopped.';
      }
      if (kind === 'status')
        return session
          ? `${session.kind} level ${session.level}, ${session.count} done, $${session.earned}`
          : 'No job.';
      if (kind === 'race') {
        const t = tracks.find((x) => x.def.id === args[1]);
        if (!t) throw new CommandError(`Tracks: ${tracks.map((x) => x.def.id).join(', ')}`);
        return begin('race', { track: t }) || `Racing ${t.def.name}.`;
      }
      if (kind === 'mayhem') {
        const s = MAYHEM_SPOTS.find((x) => x.id === args[1]);
        if (!s) throw new CommandError(`Spots: ${MAYHEM_SPOTS.map((x) => x.id).join(', ')}`);
        return begin('mayhem', { spot: s }) || `Mayhem: ${s.name}.`;
      }
      if (kind !== 'taxi' && kind !== 'courier' && kind !== 'vigilante')
        throw new CommandError('Unknown job.');
      return begin(kind) || `${NAMES[kind]} started.`;
    },
  });
  commands.register({
    name: 'stash',
    usage: 'stash [list|tp <n>|find <n>]',
    help: 'Stashes: count them, go to one, or mark one found',
    run: (args) => {
      const sub = args[0] ?? 'list';
      if (sub === 'tp') {
        const st = stashTarget(args[1]);
        if (driving.busy) driving.forceExit();
        handle.placePlayer({ x: st.x + 3, y: st.y, z: st.z, yaw: 0 });
        return `At stash ${st.index}.`;
      }
      if (sub === 'find') {
        collectStash(stashTarget(args[1]).index);
        return `${stashCount(found, stashes.length)} of ${stashes.length} found.`;
      }
      return `${stashCount(found, stashes.length)} of ${stashes.length} found.`;
    },
  });
  commands.register({
    name: 'activity',
    usage: 'activity tp <race id|mayhem id|crane>',
    help: 'Go to a race start, a Mayhem marker or the export crane (on foot)',
    run: (args) => {
      if (args[0] !== 'tp') throw new CommandError('Usage: activity tp <id>');
      const id = args[1] ?? '';
      const p =
        tracks.find((t) => t.def.id === id)?.grid ?? mayhemPlaces.get(id) ?? (id === 'crane' ? crane : null);
      if (!p)
        throw new CommandError(
          `Places: ${[...tracks.map((t) => t.def.id), ...mayhemPlaces.keys(), 'crane'].join(', ')}`,
        );
      if (driving.busy) driving.forceExit();
      handle.placePlayer({ x: p.x, y: p.y, z: p.z, yaw: p.yaw });
      return `At ${p.name}.`;
    },
  });
  probes.register('activities', () => {
    const at = playerXZ();
    let nearest: { index: number; x: number; y: number; z: number; d: number } | null = null;
    for (const st of stashes) {
      if (stashFound(found, st.index)) continue;
      const d = Math.hypot(st.x - at.x, st.z - at.z);
      if (!nearest || d < nearest.d) nearest = { index: st.index, x: st.x, y: st.y, z: st.z, d };
    }
    return {
      session: session
        ? {
            kind: session.kind,
            level: session.level,
            count: session.count,
            earned: session.earned,
            job: session.job,
            timeLeft: session.timeLeft,
          }
        : null,
      job: missions.job()?.def.id ?? null,
      prompt: prompt.current,
      records,
      stashes: { found: stashCount(found, stashes.length), total: stashes.length, nearest },
      export: { round: board.round, delivered: board.delivered, wants: board.wants.map((w) => ({ ...w })) },
      crane: crane ? { x: crane.x, y: crane.y, z: crane.z } : null,
      races: tracks.map((t) => ({
        id: t.def.id,
        x: t.grid.x,
        y: t.grid.y,
        z: t.grid.z,
        yaw: t.grid.yaw,
        checkpoints: t.checkpoints.length,
        length: Math.round(t.length),
      })),
      mayhem: [...mayhemPlaces].map(([id, p]) => ({ id, x: p.x, y: p.y, z: p.z })),
    };
  });

  return {
    blips: (add) => {
      for (const t of tracks) add('race', t.grid.x, t.grid.z);
      for (const p of mayhemPlaces.values()) add('mayhem', p.x, p.z);
      if (crane) add('export', crane.x, crane.z);
    },
    capture: () => {
      const activities: Record<string, Record<string, number>> = {};
      for (const [k, v] of Object.entries(records)) activities[k] = { ...v };
      return { stashes: [...found], activities };
    },
    restore: (progress) => {
      if (session && missions.job()) missions.stopJob('');
      session = null;
      found = progress.stashes.map((w) => w >>> 0);
      for (const k of Object.keys(records)) delete records[k];
      for (const [k, v] of Object.entries(progress.activities)) records[k] = { ...v };
      const e = progress.activities['export'];
      board.restore(e?.['round'] ?? 0, e?.['mask'] ?? 0, e?.['delivered'] ?? 0);
    },
  };
}
