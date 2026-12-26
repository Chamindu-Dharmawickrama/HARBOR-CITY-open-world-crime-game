import * as THREE from 'three';
import { clamp } from '../../core/math';
import { CommandError, numberArg, toggleArg } from '../../debug/command-registry';
import type { RenderContext, RenderSystem } from '../../ecs/scheduler';
import { GROUPS_STATIC_WORLD } from '../../physics/collision-groups';
import { createRayHit } from '../../physics/physics-world';
import { createBuildingMaterial } from '../../rendering/materials/building-material';
import { createGroundMaterial } from '../../rendering/materials/ground-material';
import type { WaterHole } from '../../rendering/materials/water-material';
import { OcclusionCuller } from '../../rendering/occlusion/occlusion-culler';
import { generateCity, layoutHash, layoutStageHashes } from '../../world/gen/city-layout';
import { minAreaRect, area as polygonArea } from '../../world/gen/geometry2d';
import type { CityDef } from '../../world/gen/types';
import { ChunkIndex } from '../../world/mesh/chunk-index';
import { SurfaceIndex } from '../../world/mesh/surface-index';
import { buildPropLibrary, createPropMaterial } from '../../world/props/prop-library';
import { Breakaway } from '../../vehicles/damage/breakaway';
import { PropManager } from '../../world/props/prop-manager';
import { buildSignAtlas, SignRenderer } from '../../world/props/sign-renderer';
import { ringsFor } from '../../world/streaming/chunk-planner';
import { ChunkStreamer } from '../../world/streaming/chunk-streamer';
import { meshFromData } from '../../world/streaming/mesh-upload';
import { WorkerPool } from '../../world/streaming/worker-pool';
import { ORBIT } from '../../rendering/camera/orbit-camera';
import { DebugBoxes } from '../debug-boxes';
import { showControlHint, type Engine } from '../engine';
import type { FeltForces } from '../felt-forces';
import { CITY_VIEWPOINTS, FLYTHROUGH_PATH } from './city-viewpoints';
import { generateParkingSpots } from '../../world/gen/parking';
import { setupForces } from './force-setup';
import { createWaterTest, setupPlayer, sidewalkSpawn, type PlayerHandle } from './player-setup';
import { setupPopulation } from './population-setup';
import { setupDriving, setupVehicles } from './vehicle-setup';
import { setupCombat } from './combat-setup';
import { setupEnemies } from './enemy-setup';
import { setupPolice } from './police-setup';
import { setupMissions, type MissionHandle } from './mission-setup';
import { linkCharacterMaterial } from '../../rendering/materials/character-material';
import { setupAnimTrace } from './anim-trace';
import { setupEnvironment } from './environment-setup';
import { setupWater } from './water-setup';
import { createAudioEngine, setupAudio } from './audio-setup';
import { setupEconomy, type EconomyHandle } from './economy-setup';
import { setupMap } from './map-setup';
import { setupActivities } from './activity-setup';
import { setupMenus, type MenuHandle } from './menu-setup';
import { setupSaves, type SaveHandle } from './save-setup';
import { MenuHost } from '../menu-host';
import { GameRoad } from '../road-conditions';
import { SaveService } from '../save-service';
import { createCombatBench } from './combat-bench';
import { createCrashBench } from './crash-bench';
import { createPoliceBench } from './police-bench';
import { createStreetBench } from './street-bench';
import { addStyleSamples } from '../../ui/style-warm-up';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { TrafficManager } from '../../ai/traffic/traffic-manager';
import type { CombatHandle } from './combat-setup';

/** On-foot spawn: the downtown sidewalk nearest this point. */
const SPAWN_NEAR = { x: 560, z: 430 };
/** The developer obstacle course is placed in open water nearest this point (by the docks). */
const COURSE_NEAR = { x: -930, z: 760 };

/**
 * Share of the shadow distance within which people and vehicles cast shadows (Medium: 60 m and
 * 100 m). Farther out a person's shadow is a few texels of the far cascade.
 */
const SHADOW_RANGE = { people: 0.3, vehicles: 0.5 } as const;

/** Hidden meshes are looked for in every frame once the camera moves (m) or turns (3.5°) this much per frame. */
const CULLING = { move: 1, turnCos: Math.cos(0.061) } as const;

/** GPU upload volume per frame while streaming (keeps the command buffer from stalling). */
const UPLOAD_BYTES_PER_FRAME = 768 * 1024;

interface Occluder {
  cx: number;
  cz: number;
  ax: number;
  az: number;
  hl: number;
  hw: number;
  y0: number;
  y1: number;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Builds the streamed city: generation, environment, workers, landmarks, props, culling. */
export async function setupCityScene(engine: Engine, city: CityDef): Promise<void> {
  const { gfx, physics, world, scheduler, commands, probes, params } = engine;
  engine.loading.setStatus('Generating Harbor City…');
  await nextFrame();
  const genStart = performance.now();
  const model = generateCity(city, params.seed);
  const generationMs = performance.now() - genStart;
  const { layout } = model;
  const index = new ChunkIndex(layout, model.graph, model.terrain, city.chunkSize);
  const hash = layoutHash(layout);

  // ---- environment -------------------------------------------------------------------------
  gfx.camera.near = ORBIT.near;
  gfx.camera.updateProjectionMatrix();
  // Benchmarks default to clear skies (comparable runs); a ?weather= pins any kind.
  const environment = setupEnvironment(
    engine,
    layout.props.filter((p) => p.type === 'lamp'),
    city.bounds,
    params.weather ?? 'clear',
  );
  const shared = environment.shared;

  const holes: WaterHole[] = layout.holes.map((h) => {
    const box = minAreaRect(h.polygon);
    return {
      centerX: box.center.x,
      centerZ: box.center.z,
      axisX: box.axis.x,
      axisZ: box.axis.z,
      halfLength: box.halfLength,
      halfWidth: box.halfWidth,
    };
  });
  const isWater = createWaterTest(model.terrain, layout);
  const water = setupWater(engine, shared, city.bounds, holes, { waterLevel: city.waterLevel, isWater });
  environment.attachWater(water);

  const groundMaterial = createGroundMaterial(shared, gfx.settings.surfaceDetail);
  const buildingMaterial = createBuildingMaterial(shared, gfx.settings.surfaceDetail);
  const propMaterial = createPropMaterial(shared);

  // ---- workers & landmarks -------------------------------------------------------------------
  engine.loading.setStatus('Starting world workers…');
  const workers = clamp((navigator.hardwareConcurrency || 4) - 2, 1, 4);
  const pool = new WorkerPool(workers, city, params.seed);
  await pool.ready();
  pool.onFailure = (error) => engine.reportFault('world worker', error);
  const landmarks = await pool.landmarks();
  const landmarkSolid = meshFromData(landmarks.solid, groundMaterial, 'landmarks:solid');
  const landmarkDetail = meshFromData(landmarks.detail, groundMaterial, 'landmarks:detail');
  for (const m of [landmarkSolid, landmarkDetail]) {
    m.castShadow = true;
    m.receiveShadow = true;
    gfx.scene.add(m);
  }
  physics.world.createCollider(
    physics.rapier.ColliderDesc.trimesh(
      landmarks.solid.positions,
      Uint32Array.from(landmarks.solid.indices),
    ).setCollisionGroups(GROUPS_STATIC_WORLD),
  );

  // ---- props, signs, streaming, occlusion ----------------------------------------------------
  const props = new PropManager(layout.props, buildPropLibrary(), propMaterial, physics, world, gfx.scene);
  scheduler.addFixed(props.createSystem());
  gfx.scene.add(
    new SignRenderer(layout.signs, buildSignAtlas(city.businessNames, city.billboardSlogans), shared.uNight)
      .mesh,
  );
  const streamer = new ChunkStreamer(
    {
      pool,
      index,
      scene: gfx.scene,
      physics,
      groundMaterial,
      buildingMaterial,
      props,
      now: () => performance.now(),
    },
    ringsFor(gfx.settings.drawDistance, gfx.settings.nearRing),
  );
  // Graphics changes (view distance) move the streaming rings with the draw distance.
  engine.bus.on('settings:qualityChanged', () => {
    streamer.rings = ringsFor(gfx.settings.drawDistance, gfx.settings.nearRing);
  });
  const culler = new OcclusionCuller(256, 128);
  let occlusionEnabled = true;
  const occluders: Occluder[] = layout.buildings
    .filter((b) => b.height >= 14)
    .flatMap((b) => {
      const footprint = b.tiers[0]?.footprint;
      if (!footprint) return [];
      const box = minAreaRect(footprint);
      // Only nearly rectangular footprints, shrunk slightly, so the occluder is inside the building.
      if (polygonArea(footprint) < 0.9 * 4 * box.halfLength * box.halfWidth) return [];
      return [
        {
          cx: box.center.x,
          cz: box.center.z,
          ax: box.axis.x,
          az: box.axis.z,
          hl: box.halfLength * 0.92,
          hw: box.halfWidth * 0.92,
          y0: b.baseY,
          y1: b.baseY + (b.tiers[0]?.top ?? b.height) * 0.98,
        },
      ];
    });
  const boxes = new DebugBoxes(world, physics, gfx.scene);

  // ---- per-frame world update ----------------------------------------------------------------
  const camera = gfx.camera;
  const viewProjection = new THREE.Matrix4();
  const lastPropUpdate = new THREE.Vector3(Infinity, 0, 0);
  let propTimer = 0;
  const candidates: { o: Occluder; score: number }[] = [];
  const forward = new THREE.Vector3();
  /** Where the camera stood and looked when hidden meshes were last looked for. */
  const culledFrom = new THREE.Vector3(Infinity, 0, 0);
  const culledToward = new THREE.Vector3();
  let cullTurn = 0;
  const cityWorld: RenderSystem = {
    name: 'cityWorld',
    phase: 'ui',
    renderUpdate(ctx: RenderContext): void {
      camera.getWorldDirection(forward);
      streamer.update(camera.position.x, camera.position.z, 3, UPLOAD_BYTES_PER_FRAME);
      propTimer += ctx.frameSeconds;
      if (propTimer > 0.4 || lastPropUpdate.distanceToSquared(camera.position) > 64) {
        propTimer = 0;
        lastPropUpdate.copy(camera.position);
        props.updateVisibility(camera.position.x, camera.position.z, gfx.settings.propDistance);
      }
      // Every second frame is enough: the occluders are smaller than the buildings by more than the
      // camera moves in between. After a jump or a quick turn it cannot wait. The far shadows (`FarCascade`)
      // are drawn in the other frames.
      cullTurn = 1 - cullTurn;
      const calm =
        culledFrom.distanceToSquared(camera.position) < CULLING.move ** 2 &&
        culledToward.dot(forward) > CULLING.turnCos;
      if (occlusionEnabled && (cullTurn === 1 || !calm)) runOcclusion();
    },
  };
  function runOcclusion(): void {
    culledFrom.copy(camera.position);
    culledToward.copy(forward);
    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    culler.begin(viewProjection.elements);
    candidates.length = 0;
    const cx = camera.position.x;
    const cz = camera.position.z;
    for (const o of occluders) {
      const dx = o.cx - cx;
      const dz = o.cz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 320 * 320 || dx * forward.x + dz * forward.z < -o.hl - o.hw) continue;
      candidates.push({ o, score: (o.hl * o.hw * (o.y1 - o.y0)) / Math.max(25, d2) });
    }
    candidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < Math.min(48, candidates.length); i++) {
      const o = (candidates[i] as { o: Occluder }).o;
      culler.addOccluder(o.cx, o.cz, o.ax, o.az, o.hl, o.hw, o.y0, o.y1);
    }
    culler.finish();
    for (const mesh of streamer.shownMeshes) {
      const b = mesh.geometry.boundingBox;
      if (b) mesh.visible = !culler.isOccluded(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z);
    }
  }
  scheduler.addRender(cityWorld);

  // ---- audio: the sound library renders now; the context starts on the first click ----------------
  engine.loading.setStatus('Synthesising sounds…');
  await nextFrame();
  const audio = createAudioEngine(engine);

  // ---- camera, bench ---------------------------------------------------------------------------
  const start = CITY_VIEWPOINTS.downtown;
  engine.flyCamera.setPose(start.x, start.y, start.z, start.yaw, start.pitch);
  engine.flyCamera.baseSpeed = 30;
  // Vehicles (parked cars follow the streaming centre — also during the benchmark).
  const parkingSpots = generateParkingSpots(layout, model.terrain);
  const surfaces = new SurfaceIndex(layout, model.graph);
  const surfaceAt = (x: number, y: number, z: number): number => surfaces.underfoot(x, y, z, model.terrain);
  const road = new GameRoad(surfaceAt, environment.weather, physics.contacts);
  const vehicleWorld = setupVehicles(engine, water.query, parkingSpots, () => camera.position, road);
  scheduler.addFixed(new Breakaway(vehicleWorld.manager, props).createFixedSystem());
  environment.attachVehicles(vehicleWorld.manager);
  // People are lit by the street lamps at night like everything else.
  linkCharacterMaterial(vehicleWorld.npcs.material, shared);
  vehicleWorld.materials.link(shared);
  // People and vehicles stop casting shadows with distance (each caster is a draw per cascade);
  // people switch to their far mesh.
  vehicleWorld.manager.shadowViewer = camera;
  vehicleWorld.npcs.shadowViewer = camera;
  const applyShadowRanges = (): void => {
    vehicleWorld.manager.shadowCastDistance = gfx.settings.shadowDistance * SHADOW_RANGE.vehicles;
    vehicleWorld.npcs.shadowCastDistance = gfx.settings.shadowDistance * SHADOW_RANGE.people;
    vehicleWorld.npcs.detailDistance = gfx.settings.characterDetail;
    vehicleWorld.manager.detailDistance = gfx.settings.vehicleDetail;
  };
  applyShadowRanges();
  engine.bus.on('settings:qualityChanged', applyShadowRanges);
  probes.register('parking', () => ({
    spots: parkingSpots.length,
    lot: parkingSpots.filter((s) => s.kind === 'lot').length,
    curb: parkingSpots.filter((s) => s.kind === 'curb').length,
    boat: parkingSpots.filter((s) => s.kind === 'boat').length,
  }));
  let playerHandle: PlayerHandle | null = null;
  let driving: PlayerVehicleController | null = null;
  let forces: FeltForces | null = null;
  if (params.bench === 'flythrough') {
    engine.flyCamera.enabled = false;
    scheduler.addRender(createFlythroughCamera(camera));
  } else if (params.bench === 'traffic') {
    // Rush hour at street level, the camera riding behind AI cars.
    engine.flyCamera.enabled = false;
    engine.timeOfDay.set(17.5);
    const spawn = sidewalkSpawn(layout, SPAWN_NEAR.x, SPAWN_NEAR.z);
    camera.position.set(spawn.x, spawn.y + 3, spawn.z);
  } else {
    const spawn = sidewalkSpawn(layout, SPAWN_NEAR.x, SPAWN_NEAR.z);
    playerHandle = setupPlayer(
      engine,
      {
        terrain: model.terrain,
        layout,
        waterLevel: city.waterLevel,
        courseNear: COURSE_NEAR,
      },
      spawn,
    );
    forces = setupForces(engine, playerHandle, () => driving);
    driving = setupDriving(engine, vehicleWorld, playerHandle);
    driving.shake = forces.shake;
    // People nearby glance at the player now and then.
    vehicleWorld.npcs.attention = playerHandle.presentation.view.root.position;
    linkCharacterMaterial(playerHandle.presentation.view.rig.mesh.material as THREE.Material, shared);
    setupAnimTrace(
      engine,
      { view: playerHandle.presentation.view, motor: playerHandle.player.motor },
      vehicleWorld.npcs,
    );
    // Stream around the spawn before the first frame (the player camera takes over from here).
    camera.position.set(spawn.x, spawn.y + 2.5, spawn.z + 4);
    showControlHint(
      engine.root,
      'Click to play · WASD move · Shift sprint · Space jump · C crouch · RMB aim · LMB fire · 1–7/Tab weapons · R reload · Q cover · F car/doors · M map · Esc menu · ` console',
    );
  }

  // Traffic, pedestrians and live traffic lights.
  const population = setupPopulation(engine, model, vehicleWorld, props, playerHandle);
  const waterQuery = water.query;
  let combatHandle: CombatHandle | null = null;
  let menus: MenuHandle | null = null;
  let saveHandle: SaveHandle | null = null;
  /** The mission stage, for the dialogue voice (who is in the scene to talk in person). */
  let missionStage: MissionHandle['stage'] | null = null;
  // Saves (IndexedDB) for normal play; benchmarks keep no state.
  const saves = playerHandle && !params.bench ? await SaveService.open(engine) : null;
  if (playerHandle && driving && forces) {
    const host = new MenuHost(engine, playerHandle);
    scheduler.addRender(host.createSystem());
    const combat = setupCombat(engine, vehicleWorld, playerHandle, driving, waterQuery, population.crowd);
    combatHandle = combat;
    const enemies = setupEnemies(
      engine,
      {
        terrain: model.terrain,
        layout,
        waterLevel: city.waterLevel,
        arenaNear: COURSE_NEAR,
        courseNear: COURSE_NEAR,
      },
      vehicleWorld,
      playerHandle,
      combat,
      population.crowd,
    );
    const police = setupPolice(
      engine,
      model,
      city.waterLevel,
      vehicleWorld,
      playerHandle,
      driving,
      combat,
      enemies,
      population,
    );
    // Story missions (not in benchmarks: nothing may start under the benchmark camera).
    let missions: MissionHandle | null = null;
    if (!params.bench)
      missions = setupMissions(
        engine,
        model,
        parkingSpots,
        vehicleWorld,
        playerHandle,
        driving,
        combat,
        enemies,
        population,
        police,
      );
    missionStage = missions?.stage ?? null;
    // Shops, safehouses, pickups, stats; the map; saves; menus.
    let economy: EconomyHandle | null = null;
    if (saves)
      economy = setupEconomy(
        engine,
        layout,
        parkingSpots,
        vehicleWorld,
        playerHandle,
        driving,
        combat,
        enemies,
        police,
        missions,
        host,
        saves,
      );
    // Side activities: jobs, races, Mayhem, Stashes, the Export Board.
    const activities =
      missions && economy
        ? setupActivities(engine, {
            model,
            city,
            parking: parkingSpots,
            vw: vehicleWorld,
            handle: playerHandle,
            driving,
            combat,
            police,
            missions,
            economy,
          })
        : null;
    const map = setupMap(
      engine,
      city,
      layout,
      playerHandle,
      driving,
      enemies,
      police,
      missions,
      economy,
      host,
      activities,
    );
    if (saves && economy)
      saveHandle = setupSaves(engine, {
        saves,
        host,
        handle: playerHandle,
        driving,
        combat,
        police,
        missions,
        economy,
        activities,
        environment,
        map,
        districtName: (x, z) => {
          const id = model.terrain.districtAt(x, z);
          return city.districts.find((d) => d.id === id)?.name ?? 'Harbor City';
        },
      });
    menus = setupMenus(engine, {
      host,
      handle: playerHandle,
      driving,
      forces,
      combat,
      audio,
      streamer,
      map,
      missions,
      economy,
      saves,
      newGame: saveHandle ? saveHandle.newGame : null,
    });
    if (params.bench === 'combat') scheduler.addRender(createCombatBench(engine));
    if (params.bench === 'police') scheduler.addRender(createPoliceBench(engine));
    if (params.bench === 'street' || params.bench === 'panic')
      scheduler.addRender(createStreetBench(engine, playerHandle, population.nav, params.bench === 'panic'));
    if (params.bench === 'crash') scheduler.addRender(createCrashBench(engine, vehicleWorld, population.net));
  }
  if (params.bench === 'traffic') scheduler.addRender(createTrafficChaseCamera(camera, population.traffic));
  setupAudio(engine, audio, {
    model,
    surfaceAt,
    environment,
    vehicleWorld,
    player: playerHandle,
    driving,
    combat: combatHandle,
    isWater: waterQuery.isWater,
    speakerDistance: (speaker) => {
      if (!missionStage) return Infinity;
      const me = missionStage.player();
      return missionStage.characterDistance(speaker, me.x, me.z);
    },
  });

  gfx.addWarmUp(() => props.warmUp(camera.position));

  // ---- prime streaming around the start position before showing the world -------------------
  const primeStart = performance.now();
  for (;;) {
    streamer.update(camera.position.x, camera.position.z, 40);
    const progress = streamer.progress();
    engine.loading.setStatus(`Streaming the city… ${Math.round(progress * 100)}%`);
    if (progress >= 0.999 || performance.now() - primeStart > 30_000) break;
    await nextFrame();
  }
  props.updateVisibility(camera.position.x, camera.position.z, gfx.settings.propDistance);
  const primeMs = performance.now() - primeStart;

  // ---- shaders: every one now, with every light in place and the start view streamed in --------
  // Compiled for the HDR target and drawn once behind the loading screen (shadow-depth programs
  // compile only when drawn), so the first explosion, helicopter or knocked lamp does not stall.
  engine.loading.setStatus('Compiling shaders…');
  await nextFrame();
  const shadersStart = performance.now();
  gfx.warmUpShaders();
  // The same for the browser's own raster pipelines (HUD gradients, masks and blurred shadows).
  const removeStyleSamples = addStyleSamples(engine.root);
  for (let i = 0; i < 3; i++) await nextFrame();
  removeStyleSamples();
  const loading = {
    primeMs: Math.round(primeMs),
    shadersMs: Math.round(performance.now() - shadersStart),
    programs: gfx.renderer.info.programs?.length ?? 0,
  };
  probes.register('loading', () => loading);
  // Normal play opens on the title menu (tests ask for it with ?title=1; a ?load= goes straight in).
  if (menus?.hasTitle && (!params.test || params.title) && !params.load) menus.showTitle();

  // ---- debug surface -------------------------------------------------------------------------
  engine.overlayLines.push(() => {
    const s = streamer.stats();
    return `streaming ${Math.round(streamer.progress() * 100)}%  meshes ${s.meshes}  pending ${s.pending}  queued ${s.queued}  colliderChunks ${s.colliderChunks}  failed ${s.failed}`;
  });
  engine.overlayLines.push(() => {
    const p = props.stats;
    return `props ${p.visible} visible  ${p.colliders} colliders  ${p.knocked} knocked  occlusion ${occlusionEnabled ? `${culler.culled}/${culler.tested} culled (${culler.occluders} occluders)` : 'off'}`;
  });
  probes.register('city', () => ({
    hash,
    stages: layoutStageHashes(layout),
    generationMs: Math.round(generationMs),
    stats: layout.stats,
    workers,
    landmarkTriangles: (landmarks.solid.indices.length + landmarks.detail.indices.length) / 3,
  }));
  probes.register('streaming', () => ({
    ...streamer.stats(),
    progress: streamer.progress(),
    x: streamer.lastX,
    z: streamer.lastZ,
    rings: streamer.rings,
    occlusion: {
      enabled: occlusionEnabled,
      tested: culler.tested,
      culled: culler.culled,
      occluders: culler.occluders,
    },
  }));
  probes.register('props', () => props.stats);
  probes.register('boxes', () => boxes.positions());

  commands.register({
    name: 'goto',
    usage: `goto <${Object.keys(CITY_VIEWPOINTS).join('|')}> | goto <x> <y|+above ground> <z> [yawDeg] [pitchDeg]`,
    help: 'Fly the camera to a named viewpoint or a position',
    run: (args) => {
      if (args.length >= 3) {
        if (engine.commands.has('fly') && !engine.flyCamera.enabled) engine.commands.execute('fly on');
        const deg = Math.PI / 180;
        const x = numberArg(args, 0, 'x');
        const z = numberArg(args, 2, 'z');
        // "+h" = h metres above the terrain.
        const yArg = args[1] ?? '';
        const y = yArg.startsWith('+')
          ? model.terrain.heightAt(x, z) + Number(yArg.slice(1))
          : numberArg(args, 1, 'y');
        engine.flyCamera.setPose(
          x,
          y,
          z,
          numberArg(args, 3, 'yaw', 0) * deg,
          numberArg(args, 4, 'pitch', 0) * deg,
        );
        return 'Camera placed.';
      }
      const name = (args[0] ?? '') as keyof typeof CITY_VIEWPOINTS;
      const view = CITY_VIEWPOINTS[name];
      if (!view) throw new CommandError(`Unknown place. Options: ${Object.keys(CITY_VIEWPOINTS).join(', ')}`);
      if (engine.commands.has('fly') && !engine.flyCamera.enabled) engine.commands.execute('fly on');
      engine.flyCamera.setPose(view.x, view.y, view.z, view.yaw, view.pitch);
      return `Camera at ${name}.`;
    },
  });
  commands.register({
    name: 'occlusion',
    usage: 'occlusion [on|off]',
    help: 'Toggle software occlusion culling',
    run: (args) => {
      occlusionEnabled = toggleArg(args, 0, occlusionEnabled);
      for (const mesh of streamer.shownMeshes) mesh.visible = true;
      return `Occlusion culling ${occlusionEnabled ? 'on' : 'off'}.`;
    },
  });
  commands.register({
    name: 'raycast',
    usage: 'raycast [x z]',
    help: 'Ray down at (x, z) (default: camera); reports collider hit vs terrain height',
    run: (args) => {
      const x = numberArg(args, 0, 'x', camera.position.x);
      const z = numberArg(args, 1, 'z', camera.position.z);
      const hit = createRayHit();
      const ok = physics.castRay(x, 400, z, 0, -1, 0, 800, hit);
      const terrain = model.terrain.heightAt(x, z);
      return JSON.stringify({
        hit: ok,
        y: ok ? Number(hit.y.toFixed(3)) : null,
        terrain: Number(terrain.toFixed(3)),
      });
    },
  });
  commands.register({
    name: 'drop',
    usage: 'drop [count]',
    help: 'Drop crates 20 m in front of the camera',
    run: (args) => {
      const count = Math.round(clamp(numberArg(args, 0, 'count', 1), 1, 32));
      camera.getWorldDirection(forward);
      for (let i = 0; i < count; i++) {
        boxes.drop(
          camera.position.x + forward.x * 20 + (i % 4) * 1.5,
          camera.position.y + 2 + Math.floor(i / 4) * 1.5,
          camera.position.z + forward.z * 20,
          1,
        );
      }
      return `Dropped ${count} crate(s).`;
    },
  });
  commands.register({
    name: 'knocktest',
    help: 'Drop a heavy crate onto the nearest knockable prop',
    run: () => {
      const id = props.nearestKnockable(camera.position.x, camera.position.z, 160);
      if (id < 0) throw new CommandError('No knockable prop nearby.');
      const prop = layout.props[id];
      if (!prop || !props.hasCollider(id))
        throw new CommandError('Nearest prop has no collider yet (stream closer).');
      boxes.drop(prop.x, prop.y + 9, prop.z, 1.4, -18, 2500);
      return JSON.stringify({ prop: id, type: prop.type });
    },
  });
  commands.register({
    name: 'streaming',
    help: 'Print streaming statistics',
    run: () => JSON.stringify({ ...streamer.stats(), progress: Number(streamer.progress().toFixed(3)) }),
  });
  probes.register('knocked', () => layout.props.map((_, i) => i).filter((i) => props.isKnocked(i)));
}

/** Benchmark camera for the traffic scenario: follows one AI car after another from behind. */
function createTrafficChaseCamera(camera: THREE.PerspectiveCamera, traffic: TrafficManager): RenderSystem {
  let target: TrafficManager['entries'][number] | null = null;
  let time = 0;
  const goal = new THREE.Vector3();
  const look = new THREE.Vector3();
  return {
    name: 'benchTrafficCamera',
    phase: 'camera',
    renderUpdate(ctx: RenderContext): void {
      time += ctx.frameSeconds;
      // Ride along for a while, then switch to the nearest other car.
      if (!target || !traffic.entries.includes(target) || time > 14) {
        time = 0;
        let best = null as typeof target;
        let bestD = Infinity;
        for (const e of traffic.entries) {
          if (e === target || e.mode !== 'physics') continue;
          const t = e.vehicle.view.root.position;
          const d = t.distanceToSquared(camera.position);
          if (d < bestD) {
            bestD = d;
            best = e;
          }
        }
        target = best ?? target;
      }
      if (!target) return;
      const root = target.vehicle.view.root;
      look.set(0, 0, 1).applyQuaternion(root.quaternion);
      goal
        .copy(root.position)
        .addScaledVector(look, -10)
        .add(new THREE.Vector3(0, 3.6, 0));
      camera.position.lerp(goal, 1 - Math.exp(-ctx.frameSeconds * 4));
      look.multiplyScalar(8).add(root.position);
      look.y += 1;
      camera.lookAt(look);
    },
  };
}

/** Benchmark camera: a fixed loop over all three islands, both bridges and the tunnel. */
function createFlythroughCamera(camera: THREE.PerspectiveCamera): RenderSystem {
  const points = FLYTHROUGH_PATH.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(points, true, 'centripetal');
  const length = curve.getLength();
  const speed = 55;
  const warmup = 6;
  let t = 0;
  const target = new THREE.Vector3();
  return {
    name: 'benchFlythrough',
    phase: 'camera',
    renderUpdate(ctx: RenderContext): void {
      t += ctx.frameSeconds;
      const travelled = Math.max(0, t - warmup) * speed;
      const u = (travelled / length) % 1;
      curve.getPointAt(u, camera.position);
      curve.getPointAt((u + 60 / length) % 1, target);
      target.y -= 18;
      camera.lookAt(target);
    },
  };
}
