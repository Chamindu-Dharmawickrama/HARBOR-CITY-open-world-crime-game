import * as THREE from 'three';
import { randomAppearance } from '../../characters/rig/appearance';
import { ENEMIES } from '../../content/enemies';
import { MISSION_PLACES, MISSIONS, STORY_CHARACTERS } from '../../content/missions/catalog';
import { ALL_VEHICLES } from '../../content/vehicles';
import { WEAPONS, weaponById } from '../../content/weapons';
import { describeBinding, type Binding, type BindingMap } from '../../core/input/bindings';
import { Rng } from '../../core/rng';
import { CommandError } from '../../debug/command-registry';
import type { MarkerKind, MissionDef } from '../../missions/mission-def';
import { MissionBoard } from '../../missions/mission-board';
import { MissionMarkers } from '../../missions/mission-markers';
import { SceneryView } from '../../missions/scenery-view';
import { MissionRunner } from '../../missions/mission-runner';
import { MissionStage } from '../../missions/mission-stage';
import type { RaceView } from '../../missions/mission-runner';
import type { ActorStatus, MissionPlace } from '../../missions/mission-world';
import { resolvePlaces } from '../../missions/places';
import { placesOf, validateMissions, type MissionCatalog } from '../../missions/validate';
import { emptyMissionHudState, MissionHud } from '../../ui/hud/mission-hud';
import type { ParkingSpot } from '../../world/gen/parking';
import type { CityModel } from '../../world/gen/city-layout';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { ActorDef } from '../../missions/mission-def';
import type { Engine } from '../engine';
import { lineVoiceSeconds, voiceCatalog } from '../voice/voice-assets';
import type { CombatHandle } from './combat-setup';
import type { EnemyHandle } from './enemy-setup';
import type { PlayerHandle } from './player-setup';
import type { PoliceHandle } from './police-setup';
import { setupCutscenes } from './cutscene-setup';
import type { Population } from './population-setup';
import type { VehicleWorld } from './vehicle-setup';

/** Friendlier names for some key codes in hints ('ShiftLeft' → 'Shift'). */
function keyName(label: string): string {
  return label
    .replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, '$1')
    .replace(/^Control$/, 'Ctrl')
    .replace(/^Arrow/, '');
}

/** The keys that walk forward, left, back and right: "WASD", or "Up / Left / Down / Right". */
export function movementKeys(bindings: BindingMap): string {
  const of = (list: readonly Binding[], sign: number): string => {
    const b = list.find((x) => x.kind === 'key' && Math.sign(x.scale) === sign);
    return b ? keyName(describeBinding(b)) : '?';
  };
  const names = [
    of(bindings.moveY, 1),
    of(bindings.moveX, -1),
    of(bindings.moveY, -1),
    of(bindings.moveX, 1),
  ];
  return names.every((n) => n.length === 1) ? names.join('') : names.join(' / ');
}

/** The flow around the runner: free roam, a mission, its title cards and the retry prompt. */
type Flow = 'free' | 'running' | 'failed' | 'retry' | 'passed';

export const MISSION_FLOW = {
  /** Seconds the failure card shows before the retry prompt. */
  failCard: 4,
  /** Seconds the retry prompt waits; walking this far away also gives up (m). */
  retryWindow: 15,
  retryWalkAway: 20,
  /** Title cards (s). */
  startCard: 4.5,
  passCard: 5,
} as const;

/** A side-activity job run on the mission runner (generated def and its places). */
export interface JobRun {
  readonly def: MissionDef;
  readonly places: readonly MissionPlace[];
  /** Called once the job is over: passed (after its card), or failed / stopped. */
  readonly done: (passed: boolean, reason: string) => void;
}

/** "1st", "2nd", "3rd", "4th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

function raceLine(text: string, race: RaceView): string {
  const lap = race.laps > 1 ? ` · lap ${race.lap}/${race.laps}` : '';
  return `${text} — ${ordinal(race.position)} of ${race.of} · checkpoint ${Math.min(race.passed + 1, race.total)}/${race.total}${lap}`;
}

export interface MissionHandle {
  readonly runner: MissionRunner;
  readonly board: MissionBoard;
  readonly stage: MissionStage;
  readonly places: ReadonlyMap<string, MissionPlace>;
  /** A mission is on (running, its failure card, the retry prompt or its pass card). */
  readonly busy: () => boolean;
  /** Drops any mission quietly and restores story progress (loading a saved game). */
  readonly restore: (passed: Iterable<string>) => void;
  /** HUD options from the settings (subtitles, tutorial hints). */
  readonly options: { subtitles: boolean; hints: boolean };
  /** Runs a side-activity job (false: something else is on). */
  readonly runJob: (job: JobRun) => boolean;
  /** Ends the running job (it fails with `reason`). */
  readonly stopJob: (reason: string) => void;
  /** The job running now (null: none). */
  readonly job: () => JobRun | null;
  /** A title card (activities use it for their results). */
  readonly banner: (title: string, sub: string, tone: 'start' | 'passed' | 'failed', seconds: number) => void;
  /** A short note on the screen (also with tutorial hints off). */
  readonly notify: (text: string, seconds?: number) => void;
  /** "{interact}" → the bound key name. */
  readonly keys: (text: string) => string;
}

/**
 * Story missions in the city: places resolved in the generated layout, the runner on a live
 * stage (vehicles, story characters, fighters), start markers, the mission HUD (objective,
 * subtitles, waypoint, title cards, hints), fail → retry from the checkpoint, and the debug
 * surface (`mission …` commands, `missions` / `mission` probes).
 */
export function setupMissions(
  engine: Engine,
  model: CityModel,
  parking: readonly ParkingSpot[],
  vw: VehicleWorld,
  handle: PlayerHandle,
  driving: PlayerVehicleController,
  combat: CombatHandle,
  enemies: EnemyHandle,
  population: Population,
  police: PoliceHandle,
): MissionHandle {
  const { gfx, physics, scheduler, commands, probes, bus, input, root } = engine;
  const { player } = handle;
  const options = { subtitles: true, hints: true };

  // ---- places and content checks ------------------------------------------------------------------
  const spawnPlace: MissionPlace = {
    id: 'spawn',
    name: 'the waterfront',
    x: handle.spawn.x,
    y: handle.spawn.y,
    z: handle.spawn.z,
    yaw: handle.spawn.yaw,
  };
  const resolved = resolvePlaces(
    MISSION_PLACES,
    { layout: model.layout, net: population.net, parking, terrain: model.terrain },
    [spawnPlace],
  );
  const places = resolved.places;
  const broken = new Set<string>();
  for (const m of MISSIONS) for (const id of placesOf(m)) if (!places.has(id)) broken.add(m.id);
  if (resolved.errors.length > 0)
    console.warn('[missions] places:', resolved.errors, 'unavailable:', [...broken]);
  const catalog: MissionCatalog = {
    places: new Set(['spawn', ...MISSION_PLACES.map((p) => p.id)]),
    characters: new Set(STORY_CHARACTERS.map((c) => c.id)),
    vehicles: new Set(ALL_VEHICLES.map((v) => v.id)),
    enemies: new Set(ENEMIES.map((e) => e.id)),
    weapons: new Set(WEAPONS.map((w) => w.id)),
    missions: new Set(MISSIONS.map((m) => m.id)),
  };
  const contentErrors = validateMissions(MISSIONS, catalog);
  if (contentErrors.length > 0) console.error('[missions] content:', contentErrors);
  const characters = new Map(STORY_CHARACTERS.map((c) => [c.id, c]));

  // ---- HUD and markers ----------------------------------------------------------------------------
  const hud = new MissionHud(root);
  const markers = new MissionMarkers(gfx.scene);
  gfx.addWarmUp(() => markers.warmUp(gfx.camera.position));
  gfx.addWarmUp(() => {
    const views = [new SceneryView('ferry'), new SceneryView('coffeeCart')];
    for (const v of views) gfx.scene.add(v.root);
    return () => {
      for (const v of views) v.dispose();
    };
  });
  const bindingOf = (action: string): Binding | undefined =>
    (input.getBindings() as Record<string, readonly Binding[] | undefined>)[action]?.[0];
  /** "{interact}" → the bound key; "{move}" → the four movement keys ("WASD"). */
  const keys = (text: string): string =>
    text.replace(/\{(\w+)\}/g, (all, action: string) => {
      if (action === 'move') return movementKeys(input.getBindings());
      const b = bindingOf(action);
      return b ? keyName(describeBinding(b)) : all;
    });

  // ---- the stage, the runner, the board -------------------------------------------------------------
  const camera = gfx.camera;
  const centre = { x: 0, z: 0 };
  const ahead = new THREE.Vector3();
  const stage = new MissionStage({
    vehicles: vw.manager,
    npcs: vw.npcs,
    enemies: enemies.manager,
    damage: vw.damage,
    parked: vw.parked,
    physics,
    recovery: vw.recovery,
    exits: vw.exits,
    router: police.router,
    bus,
    player,
    driving,
    ring: gfx.settings.nearRing,
    centre: () => {
      centre.x = camera.position.x;
      centre.z = camera.position.z;
      return centre;
    },
    vehicleDef: (id) => ALL_VEHICLES.find((v) => v.id === id),
    enemyDef: (id) => ENEMIES.find((e) => e.id === id),
    appearance: (character, seed) =>
      characters.get(character)?.look ?? randomAppearance(new Rng(`${engine.params.seed}:mission:${seed}`)),
    heat: () => police.wanted.level,
    raiseHeat: (level) => police.raiseHeat(level),
    clearHeat: () => police.clearHeat('mission'),
    give: (weapon, ammo) => {
      const def = weaponById(weapon);
      if (def) combat.player.give(def, ammo, true);
    },
    pay: (amount) => police.pay(amount, 'mission'),
    help: (text, seconds) => {
      if (options.hints) hud.showHint(keys(text), seconds);
    },
    placePlayer: (x, y, z, yaw) => handle.placePlayer({ x, y, z, yaw }),
    setClock: (hours) => engine.timeOfDay.set(hours),
    notify: (text) => hud.showHint(text, 4),
    inView: (x, z) => {
      camera.getWorldDirection(ahead);
      const dx = x - camera.position.x;
      const dz = z - camera.position.z;
      return dx * ahead.x + dz * ahead.z > 0.35 * Math.hypot(dx, dz) * Math.hypot(ahead.x, ahead.z);
    },
    isPlayer: (character) => characters.has(character) && characters.get(character)?.look === null,
    waterLevel: model.terrain.waterLevel,
    presentation: handle.presentation,
    scene: gfx.scene,
  });
  stage.setPlaces(places.values());
  // Subtitles stay up until a line's rendered voice has been heard out.
  const runner = new MissionRunner(stage, bus, { voiceSeconds: lineVoiceSeconds(voiceCatalog()) });
  // Fights the story asks for and cutscenes are nobody else's business.
  police.truce = () => runner.quiet;
  const board = new MissionBoard(MISSIONS, (id) => places.get(id), broken);

  let flow: Flow = 'free';
  let flowTime = 0;
  let prompt = '';
  let retryAsked = false;
  const retryFrom = { x: 0, z: 0 };
  let job: JobRun | null = null;
  /** A job's end, reported once its card is down (the next job may start then). */
  const endJob = (passed: boolean, reason: string): void => {
    const j = job;
    job = null;
    j?.done(passed, reason);
  };

  const begin = (def: MissionDef): void => {
    hud.clearHint();
    runner.start(def);
    flow = 'running';
    hud.showBanner(def.title.toUpperCase(), def.tagline ?? '', 'start', MISSION_FLOW.startCard);
  };
  const giveUp = (): void => {
    runner.abandon();
    board.disarm();
    flow = 'free';
    prompt = '';
  };

  bus.on('player:died', () => runner.fail('You were FLATLINED.'));
  bus.on('player:arrested', () => runner.fail('You were CUFFED.'));
  bus.on('mission:failed', ({ reason, job: isJob }) => {
    // Dropped or restarted from the console in the same step: nothing to retry.
    if (runner.state !== 'failed') return;
    flow = 'failed';
    flowTime = 0;
    hud.clearHint();
    if (!isJob) hud.showBanner('MISSION FAILED', reason, 'failed', MISSION_FLOW.failCard + 1);
    else {
      // Jobs have no retry: the activity reports the result.
      runner.abandon();
      flow = 'free';
      endJob(false, reason);
    }
  });
  bus.on('mission:passed', ({ mission, reward, job: isJob }) => {
    flow = 'passed';
    hud.clearHint();
    if (isJob) return;
    board.pass(mission);
    hud.showBanner('MISSION PASSED', reward > 0 ? `+${reward}` : '', 'passed', MISSION_FLOW.passCard);
  });

  // Answering the retry prompt with interact must not also open a car door (vehicles run later).
  scheduler.addFixed({
    name: 'missionInput',
    phase: 'input',
    fixedUpdate: () => {
      // A `use` step (stairs, a lift): the key belongs to the mission there.
      if (flow === 'running' && runner.wantsUse && input.pressed('interact')) {
        input.consume('interact');
        stage.used = true;
        return;
      }
      if (flow !== 'retry' || !input.pressed('interact')) return;
      input.consume('interact');
      retryAsked = true;
    },
  });
  setupCutscenes(engine, {
    runner,
    stage,
    handle,
    holster: (on) => {
      combat.player.holstered = on;
    },
    keyName: (action) => {
      const b = bindingOf(action);
      return b ? keyName(describeBinding(b)) : action;
    },
  });
  scheduler.addFixed({
    name: 'missionStage',
    phase: 'ai',
    fixedUpdate: (ctx) => stage.fixedUpdate(ctx.dt),
  });
  scheduler.addFixed({
    name: 'missions',
    phase: 'gameplay',
    fixedUpdate: (ctx) => {
      const dt = ctx.dt;
      flowTime += dt;
      runner.tick(dt);
      stage.used = false;
      prompt = '';
      switch (flow) {
        case 'free': {
          if (!player.alive || player.cuffed || player.placing) break;
          const p = stage.player();
          const r = board.step(p, police.wanted.level);
          prompt = r.prompt;
          if (r.start) begin(r.start);
          break;
        }
        case 'running': {
          const use = runner.objective.use;
          if (use) {
            const key = bindingOf('interact');
            prompt = `${key ? keyName(describeBinding(key)) : 'Interact'}  ${use}`;
          }
          break;
        }
        case 'passed':
          if (runner.dialogue.idle) {
            runner.reset();
            flow = 'free';
            if (job) endJob(true, '');
          }
          break;
        case 'failed': {
          // After the card, once the player is back on their feet (respawned / released).
          if (flowTime < MISSION_FLOW.failCard || !player.alive || player.cuffed || player.placing) break;
          const p = stage.player();
          flow = 'retry';
          flowTime = 0;
          retryAsked = false;
          retryFrom.x = p.x;
          retryFrom.z = p.z;
          break;
        }
        case 'retry': {
          const p = stage.player();
          if (retryAsked) {
            retryAsked = false;
            if (runner.retry()) {
              flow = 'running';
              const def = runner.def;
              if (def) hud.showBanner(def.title.toUpperCase(), 'Retry from the checkpoint', 'start', 2.5);
            }
            break;
          }
          if (
            flowTime > MISSION_FLOW.retryWindow ||
            Math.hypot(p.x - retryFrom.x, p.z - retryFrom.z) > MISSION_FLOW.retryWalkAway
          ) {
            giveUp();
            break;
          }
          const key = bindingOf('interact');
          prompt = `${key ? keyName(describeBinding(key)) : 'Interact'}  Retry from checkpoint · walk away to quit`;
          break;
        }
      }
    },
  });

  // ---- HUD, waypoint and markers each frame ----------------------------------------------------------
  const state = emptyMissionHudState();
  const v3 = new THREE.Vector3();
  const playerPos = { x: 0, y: 0, z: 0 };
  let markerPlayerVehicle: string | null = null;
  const showActor = (id: string, def: ActorDef, s: ActorStatus): void => {
    if (def.kind === 'pickup') {
      if (!s.collected) markers.pickup(s.x, s.y, s.z);
      return;
    }
    const kind: MarkerKind = def.marker ?? (def.kind === 'enemy' ? 'target' : 'none');
    if (kind === 'none' || !s.alive || s.surrendered) return;
    if (def.kind === 'vehicle') {
      if (id === markerPlayerVehicle) return;
      const v = stage.vehicleOf(id);
      if (v) {
        const q = v.view.root.position;
        markers.chevron(kind, q.x, q.y, q.z, v.def.height);
      }
      return;
    }
    const npc = stage.npcOf(id);
    const q = npc ? npc.view.root.position : s;
    markers.chevron(kind, q.x, q.y, q.z, 1.85);
  };
  scheduler.addRender({
    name: 'missionHud',
    phase: 'ui',
    renderUpdate: (ctx) => {
      const o = runner.objective;
      const running = flow === 'running';
      const me = stage.player();
      playerPos.x = me.x;
      playerPos.y = me.y;
      playerPos.z = me.z;
      markerPlayerVehicle = me.vehicle;
      state.objective = running ? (o.race ? raceLine(o.text, o.race) : o.text) : '';
      state.warning = running ? o.warning : '';
      state.warningTime = running ? o.warningTime : 0;
      state.timer = running ? o.timer : null;
      state.prompt = prompt;
      const line = runner.dialogue.current;
      const who = line ? characters.get(line.speaker) : undefined;
      const subtitled = line !== null && options.subtitles;
      state.speaker = subtitled ? (line.tone === 'stranger' ? '???' : (who?.name ?? line.speaker)) : '';
      state.speakerColour = who?.colour ?? '#ffffff';
      state.line = subtitled ? line.text : '';
      // Waypoint: projected onto the screen, or an arrow on the edge pointing toward it.
      const w = state.waypoint;
      const t = running ? o.target : null;
      w.visible = t !== null;
      if (t) {
        const width = engine.gfx.viewWidth;
        const height = engine.gfx.viewHeight;
        v3.set(t.x, t.y + 1.4, t.z).project(camera);
        const behind = v3.z > 1;
        let nx = behind ? -v3.x : v3.x;
        let ny = behind ? -v3.y : v3.y;
        const margin = 0.9;
        w.onScreen = !behind && Math.abs(nx) <= margin && Math.abs(ny) <= margin;
        if (!w.onScreen) {
          const k = margin / Math.max(Math.abs(nx), Math.abs(ny), 1e-6);
          nx *= k;
          ny *= k;
          w.angle = Math.atan2(nx, ny);
        }
        w.x = ((nx + 1) / 2) * width;
        w.y = ((1 - ny) / 2) * height;
        w.distance = Math.hypot(t.x - playerPos.x, t.z - playerPos.z);
      }
      hud.update(state, ctx.frameSeconds);
      stage.renderUpdate(ctx.alpha, ctx.frameSeconds);
      // World markers.
      markers.begin(ctx.frameSeconds);
      if (flow === 'free') for (const m of board.available) markers.start(m.place.x, m.place.y, m.place.z);
      if (running && !runner.cut) {
        const d = o.destination;
        if (d) markers.destinationAt(d.x, d.y, d.z, d.radius);
        stage.forEachPresent(showActor);
      }
    },
  });

  // ---- debug surface ----------------------------------------------------------------------------------
  const missionById = (id: string | undefined): MissionDef => {
    const def = MISSIONS.find((m) => m.id === id || String(m.order) === id);
    if (!def)
      throw new CommandError(`Unknown mission "${id ?? ''}". Try: ${MISSIONS.map((m) => m.id).join(', ')}`);
    return def;
  };
  commands.register({
    name: 'mission',
    usage:
      'mission list | start <id|n> | pass | fail [reason] | skip | retry | quit | unlock [id|all] | tp [place] | places',
    help: 'Story missions: list, start (teleports to the marker), pass/fail/skip the step, retry, unlock, go to a place',
    run: (args) => {
      const sub = args[0] ?? 'list';
      switch (sub) {
        case 'list':
          return MISSIONS.map((m) => {
            const tag = board.passed.has(m.id)
              ? 'passed'
              : broken.has(m.id)
                ? 'unavailable'
                : board.available.some((a) => a.mission.id === m.id)
                  ? 'available'
                  : 'locked';
            return `${m.order}. ${m.id} — ${m.title} (${tag})`;
          }).join('\n');
        case 'start': {
          const def = missionById(args[1]);
          if (broken.has(def.id)) throw new CommandError(`${def.id} cannot run in this city (places).`);
          board.unlock(def.id);
          const at = places.get(def.start);
          if (at) handle.placePlayer({ x: at.x, y: at.y, z: at.z, yaw: at.yaw });
          begin(def);
          return `Started ${def.id}.`;
        }
        case 'pass':
          if (!runner.forcePass()) throw new CommandError('No mission running.');
          return 'Passed.';
        case 'fail':
          if (!runner.running) throw new CommandError('No mission running.');
          runner.fail(args.slice(1).join(' ') || 'Failed from the console.');
          return 'Failed.';
        case 'skip':
          if (!runner.skip()) throw new CommandError('No mission running.');
          return `Now: ${runner.step?.id ?? 'done'}.`;
        case 'retry':
          if (flow !== 'failed' && flow !== 'retry') throw new CommandError('No failed mission.');
          flow = 'retry';
          retryAsked = true;
          return 'Retrying.';
        case 'quit':
          if (flow === 'running') runner.fail('Quit.');
          giveUp();
          return 'Mission dropped.';
        case 'unlock':
          board.unlock(args[1] === undefined || args[1] === 'all' ? null : missionById(args[1]).id);
          return `Available: ${board.available.map((a) => a.mission.id).join(', ') || 'none'}.`;
        case 'tp': {
          const id = args[1] ?? board.available[0]?.place.id;
          // Story places, then those of a running side job.
          const at = id ? (places.get(id) ?? job?.places.find((p) => p.id === id)) : undefined;
          if (!at) throw new CommandError(`Unknown place "${id ?? ''}".`);
          if (driving.busy) driving.forceExit();
          handle.placePlayer({ x: at.x, y: at.y, z: at.z, yaw: at.yaw });
          return `At ${at.id}.`;
        }
        case 'places':
          return [...places.values()].map((p) => `${p.id} (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`).join('\n');
        default:
          throw new CommandError(`Unknown subcommand "${sub}".`);
      }
    },
  });
  probes.register('missions', () => ({
    available: board.available.map((a) => ({
      id: a.mission.id,
      x: a.place.x,
      y: a.place.y,
      z: a.place.z,
    })),
    passed: [...board.passed],
    broken: [...broken],
    placeErrors: resolved.errors,
    contentErrors,
    places: places.size,
  }));
  probes.register('mission', () => {
    const o = runner.objective;
    return {
      flow,
      state: runner.state,
      id: runner.def?.id ?? null,
      step: runner.step?.id ?? null,
      index: runner.index,
      completed: runner.completed,
      checkpoint: runner.checkpoint,
      retries: runner.retries,
      failReason: runner.failReason,
      objective: o.text,
      target: o.target ? { ...o.target } : null,
      destination: o.destination ? { ...o.destination } : null,
      warning: o.warning,
      timer: o.timer,
      line: runner.dialogue.current ? { ...runner.dialogue.current } : null,
      linesShown: runner.dialogue.shown,
      prompt,
      banner: hud.bannerText,
      hint: hud.hintText,
      actors: stage.describe(),
    };
  });
  engine.overlayLines.push(() => {
    if (flow === 'free') return '';
    return `mission ${runner.def?.id ?? '-'} ${flow} step ${runner.step?.id ?? '-'} (${runner.index}) t ${runner.stepTime.toFixed(1)}`;
  });
  return {
    runner,
    board,
    stage,
    places,
    busy: () => flow !== 'free',
    restore: (passed) => {
      job = null;
      if (runner.running) runner.fail('Loaded a saved game.');
      if (runner.state === 'failed') runner.abandon();
      else if (runner.state !== 'idle') runner.reset();
      flow = 'free';
      prompt = '';
      retryAsked = false;
      hud.clearHint();
      board.restore(passed);
    },
    options,
    runJob: (j) => {
      if (flow !== 'free' || !player.alive || player.cuffed) return false;
      stage.addPlaces(j.places);
      job = j;
      hud.clearHint();
      runner.start(j.def);
      flow = 'running';
      return true;
    },
    stopJob: (reason) => {
      if (job && runner.running) runner.fail(reason);
    },
    job: () => job,
    banner: (title, sub, tone, seconds) => hud.showBanner(title, sub, tone, seconds),
    notify: (text, seconds = 4) => hud.showHint(text, seconds),
    keys,
  };
}
