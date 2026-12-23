import * as THREE from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import {
  createSkyBody,
  daylight,
  moonIllumination,
  moonPhase,
  moonPosition,
  sunPosition,
} from '../../core/celestial';
import { clamp } from '../../core/math';
import {
  isWeatherKind,
  WEATHER_KINDS,
  WEATHER_TIMING,
  WeatherState,
  type WeatherKind,
} from '../../core/weather';
import { CommandError, numberArg, toggleArg } from '../../debug/command-registry';
import type { RenderContext } from '../../ecs/scheduler';
import { ALL_GROUPS, Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit } from '../../physics/physics-world';
import type { Headlights } from '../../rendering/effects/headlights';
import { FarCascade } from '../../rendering/environment/far-cascade';
import { HeightFog } from '../../rendering/environment/height-fog';
import { bakeLightMap, type LampLight, type LightMapBounds } from '../../rendering/environment/light-map';
import { Rain } from '../../rendering/environment/rain';
import { SkyDome } from '../../rendering/environment/sky-dome';
import { SkyEnvironment } from '../../rendering/environment/sky-environment';
import { createSkyState, evaluateSky, type SkyState } from '../../rendering/environment/sky-model';
import { createUnderwaterLook, evaluateUnderwater } from '../../rendering/environment/underwater';
import { createSharedUniforms, type SharedMaterialUniforms } from '../../rendering/materials/glsl';
import { enableShadowProxies } from '../../rendering/shadow-layers';
import type { VehicleManager } from '../../vehicles/vehicle-manager';
import type { PropSpec } from '../../world/gen/types';
import type { Engine } from '../engine';
import type { WaterScene } from './water-setup';

export const ENVIRONMENT = {
  /** Street lamp pools: radius (m) and peak brightness in the baked light map. */
  lampRadius: 9,
  lampStrength: 0.85,
  /** Lamp head offset from the pole along its facing (m). */
  lampReach: 1.55,
  /** Rebuild the environment map when the key light turns this far (rad) or the look shifts. */
  envAngle: (1.5 * Math.PI) / 180,
  envLook: 0.04,
  /** Shadow depth bias for the sun cascades. */
  shadowBias: -0.0004,
  shadowNormalBias: 0.05,
  /** The eye counts as under water this far below the surface, and back above at the surface. */
  underEnter: 0.04,
  underLeave: 0.0,
} as const;

/** Colour of rain drops lit by the city at night (linear). */
const RAIN_NIGHT_LIGHT = new THREE.Color(0.3, 0.27, 0.22);
/** Rain lands on the city and on vehicles; over open water it falls to the surface (not the bed). */
const RAIN_GROUND = interactionGroups(ALL_GROUPS, Group.WORLD | Group.VEHICLE);

export interface EnvironmentHandle {
  readonly shared: SharedMaterialUniforms;
  readonly weather: WeatherState;
  readonly sky: SkyState;
  /** Vehicles get headlight beams and brighter lamps at night. */
  attachVehicles(vehicles: VehicleManager): void;
  /** The harbour: with it, the camera can go under water (fog, light, surface from below, bed). */
  attachWater(water: WaterScene): void;
  /** The camera is under water this frame. */
  readonly underwater: boolean;
}

/**
 * Time of day, weather and light for the city: the sky dome and its environment map, the sun
 * (cascaded shadows) and moon, hemisphere ambient, height fog, exposure, rain, wet materials,
 * baked lamp light, headlights and the post look. Weather is simulated on the fixed step; the
 * look is evaluated every frame from the clock and the blended weather.
 */
export function setupEnvironment(
  engine: Engine,
  lamps: readonly PropSpec[],
  bounds: LightMapBounds,
  initial: WeatherKind,
): EnvironmentHandle {
  const { gfx, physics, scheduler, commands, probes, bus, timeOfDay, params } = engine;
  const scene = gfx.scene;
  const camera = gfx.camera;
  const shared = createSharedUniforms();

  // ---- baked lamp light ------------------------------------------------------------------------
  const pools: LampLight[] = lamps.map((p) => ({
    x: p.x + Math.sin(p.rotY) * ENVIRONMENT.lampReach,
    z: p.z + Math.cos(p.rotY) * ENVIRONMENT.lampReach,
    radius: ENVIRONMENT.lampRadius,
    strength: ENVIRONMENT.lampStrength,
  }));
  const lightMap = bakeLightMap(pools, bounds);
  shared.uLightMap.value = lightMap.texture;
  shared.uLightMapXform.value.copy(lightMap.transform);

  // ---- sky, lights, fog ------------------------------------------------------------------------
  const dome = new SkyDome();
  scene.add(dome.mesh);
  scene.background = null;
  const env = new SkyEnvironment(gfx.renderer, dome.material, gfx.settings.envSize);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  scene.add(hemi);
  const sun = new SunLight(0xffffff, 0);
  sun.castShadow = gfx.settings.shadows;
  sun.shadow.mapSize.setScalar(gfx.settings.shadowMapSize);
  sun.shadow.camera.far = gfx.settings.shadowDistance;
  sun.shadow.bias = ENVIRONMENT.shadowBias;
  sun.shadow.normalBias = ENVIRONMENT.shadowNormalBias;
  // Vehicles cast through single-draw proxies on their own layer.
  enableShadowProxies(sun.shadow.camera);
  const farCascade = new FarCascade(sun.shadow);
  scene.add(sun);
  const fog = new HeightFog(0xffffff, 0, gfx.settings.drawDistance);
  scene.fog = fog;

  // ---- weather -----------------------------------------------------------------------------------
  const weather = new WeatherState(engine.rngs.get('weather'), initial);
  // Benchmarks and pinned URLs hold their weather; normal play cycles.
  weather.auto = params.bench === null && params.weather === null;
  let water: WaterScene | null = null;
  const rain = new Rain(gfx.settings.rainDrops, engine.rngs.get('rainFx'), createGroundAt(physics));
  scene.add(rain.streaks, rain.splashes);
  let windAngle = engine.rngs.get('wind').range(0, Math.PI * 2);
  let lastKind = weather.kind;

  scheduler.addFixed({
    name: 'weather',
    phase: 'late',
    fixedUpdate: (ctx) => {
      weather.step(ctx.dt, timeOfDay.rate * ctx.dt, camera.position.x, camera.position.z);
      if (weather.kind !== lastKind) {
        bus.emit('weather:changed', { from: lastKind, to: weather.kind, seconds: WEATHER_TIMING.transition });
        lastKind = weather.kind;
      }
      for (const s of weather.strikes)
        bus.emit('weather:lightning', { x: s.x, z: s.z, distance: s.distance });
      for (const t of weather.heard) bus.emit('weather:thunder', { distance: t.distance });
    },
  });

  // ---- per frame ---------------------------------------------------------------------------------
  const sunBody = createSkyBody();
  const moonBody = createSkyBody();
  const sky = createSkyState();
  const envDir = new THREE.Vector3(0, -1, 0);
  let envNight = -1;
  let envClouds = -1;
  let vehicles: VehicleManager | null = null;
  let beams: Headlights | null = null;
  const rainLight = new THREE.Color();
  const wind = shared.uWind.value;
  const under = createUnderwaterLook();
  let underwater = false;
  let underDepth = 0;

  /** Eye below the surface of open water (not in the tunnel below sea level), with hysteresis. */
  function eyeUnderwater(): boolean {
    if (!water) return false;
    const q = water.query;
    const p = camera.position;
    const depth = q.waterLevel - p.y;
    const limit = underwater ? ENVIRONMENT.underLeave : ENVIRONMENT.underEnter;
    underDepth = Math.max(0, depth);
    return depth > limit && q.isWater(p.x, p.z);
  }

  function update(dt: number): void {
    const hours = timeOfDay.hours;
    sunPosition(hours, sunBody);
    moonPosition(timeOfDay.day, hours, moonBody);
    const phase = moonPhase(timeOfDay.day, hours);
    evaluateSky(
      {
        sun: sunBody,
        moon: moonBody,
        moonLight: moonIllumination(phase),
        weather: weather.current,
        flash: weather.flash,
      },
      sky,
    );
    const w = weather.current;

    dome.apply(sky, sunBody, moonBody, phase);
    dome.follow(camera);
    windAngle += dt * 0.004;
    const wx = Math.cos(windAngle) * w.wind;
    const wz = Math.sin(windAngle) * w.wind;
    dome.drift(dt, w.wind, Math.cos(windAngle), Math.sin(windAngle));

    sun.color.copy(sky.keyColor);
    sun.intensity = sky.keyIntensity;
    sun.position.copy(sky.keyDir).multiplyScalar(100);
    sun.castShadow = gfx.settings.shadows && sky.keyIntensity > 0.02;
    if (sun.shadow.mapSize.x !== gfx.settings.shadowMapSize) {
      // Quality changed: a new map size needs a new shadow map.
      sun.shadow.mapSize.setScalar(gfx.settings.shadowMapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    sun.shadow.camera.far = gfx.settings.shadowDistance;
    hemi.color.copy(sky.hemiSky);
    hemi.groundColor.copy(sky.hemiGround);
    hemi.intensity = sky.hemiIntensity;
    fog.color.copy(sky.fogColor);
    fog.density = sky.fogDensity;
    fog.edge = gfx.settings.drawDistance;
    scene.environmentIntensity = sky.envIntensity;
    gfx.renderer.toneMappingExposure = sky.exposure;

    shared.uNight.value = sky.night;
    shared.uTime.value += dt;
    shared.uWet.value = weather.wetness;
    shared.uPuddles.value = weather.puddles;
    shared.uRain.value = w.rain;
    wind.set(wx, wz);

    // Environment map: rebuilt in two stages when the light has moved enough.
    if (
      sky.keyDir.dot(envDir) < Math.cos(ENVIRONMENT.envAngle) ||
      Math.abs(sky.night - envNight) > ENVIRONMENT.envLook ||
      Math.abs(w.clouds - envClouds) > ENVIRONMENT.envLook ||
      sky.flash > 0.3
    ) {
      envDir.copy(sky.keyDir);
      envNight = sky.night;
      envClouds = w.clouds;
      env.request();
    }
    const map = env.update();
    if (map) scene.environment = map;

    // Under water: the water is the fog, the sky is gone, the bed shows, rain does not fall.
    underwater = eyeUnderwater();
    if (water) {
      fog.underwater(underwater, gfx.settings.drawDistance);
      water.seabed.visible = underwater;
      water.motes.points.visible = underwater;
      if (underwater) {
        evaluateUnderwater(sky, underDepth, w.rain + w.fog * 0.5, under);
        fog.color.copy(under.color);
        fog.density = under.extinction;
        water.underside.uUnderSky.value.copy(under.surfaceSky);
        water.underside.uUnderDeep.value.copy(under.surfaceDeep);
        water.seabedLook.uCaustics.value = under.caustics;
        water.motes.update(camera, shared.uTime.value, under.color, gfx.viewHeight);
      }
      dome.setUnderwater(underwater, under.color);
    }

    const day = daylight(sunBody.elevation);
    gfx.post.apply({
      bloomThreshold: 1.1 + 2.4 * day,
      bloomIntensity: 0.9 - 0.45 * day,
      wetness: weather.wetness,
      puddles: weather.puddles,
      underwater: underwater ? 1 : 0,
      time: shared.uTime.value,
    });
    // Drops catch the street lights at night (the ambient alone would hide them).
    rainLight
      .copy(sky.hemiSky)
      .multiplyScalar(0.35 + 0.5 * sky.hemiIntensity)
      .lerp(RAIN_NIGHT_LIGHT, sky.night * 0.7);
    rain.update(dt, underwater ? 0 : w.rain, wx, wz, rainLight, camera.position);

    if (vehicles) vehicles.night = sky.night;
    if (beams) beams.scatter = Math.min(1, w.rain + w.fog);
  }

  // After the cameras have moved: the dome and the rain box follow this frame's camera.
  scheduler.addRender({
    name: 'environment',
    phase: 'ui',
    renderUpdate: (ctx: RenderContext): void => {
      update(ctx.frameSeconds);
      farCascade.prepare(camera);
    },
  });

  // Before the first frame: evaluate the look, then build a full environment map from it.
  update(0);
  scene.environment = env.buildNow();
  engine.gfx.redrawAfterLoss.push(() => {
    scene.environment = env.buildNow();
    farCascade.redraw();
  });

  // ---- debug surface -----------------------------------------------------------------------------
  commands.register({
    name: 'weather',
    usage: `weather <${WEATHER_KINDS.join('|')}|auto> [seconds]`,
    help: 'Change the weather (0 s = at once, including wet roads); auto resumes the cycle',
    run: (args) => {
      const kind = (args[0] ?? '').toLowerCase();
      if (kind === 'auto') {
        weather.auto = true;
        return `Weather cycle on (now ${weather.kind}).`;
      }
      if (kind === 'strike') {
        weather.strike(camera.position.x, camera.position.z);
        return 'Lightning.';
      }
      if (!isWeatherKind(kind))
        throw new CommandError(`Unknown weather. Options: ${WEATHER_KINDS.join(', ')}, auto, strike`);
      const seconds = clamp(numberArg(args, 1, 'seconds', 0), 0, 600);
      const from = weather.kind;
      weather.auto = false;
      weather.set(kind, seconds);
      lastKind = kind;
      bus.emit('weather:changed', { from, to: kind, seconds });
      return `Weather ${kind}${seconds > 0 ? ` over ${seconds} s` : ''}.`;
    },
  });
  commands.register({
    name: 'farshadows',
    usage: 'farshadows [on|off]',
    help: 'Draw the far shadows every second frame (on) or in every frame (off)',
    run: (args) => {
      farCascade.enabled = toggleArg(args, 0, farCascade.enabled);
      return `Far shadows ${farCascade.enabled ? 'every second frame' : 'in every frame'}.`;
    },
  });
  probes.register('environment', () => ({
    hours: timeOfDay.hours,
    day: timeOfDay.day,
    weather: weather.kind,
    from: weather.from,
    blend: weather.blend,
    auto: weather.auto,
    current: { ...weather.current },
    wetness: weather.wetness,
    puddles: weather.puddles,
    flash: weather.flash,
    sunElevation: sunBody.elevation,
    moonElevation: moonBody.elevation,
    moonKey: sky.moonKey,
    keyIntensity: sky.keyIntensity,
    night: sky.night,
    exposure: sky.exposure,
    fogDensity: sky.fogDensity,
    envBuilds: env.builds,
    shadows: sun.castShadow,
    cascadesDrawn: { ...farCascade.drawn },
    lamps: pools.length,
    rain: rain.describe(),
    passes: gfx.post.passes,
    underwater: {
      on: underwater,
      depth: underDepth,
      extinction: underwater ? under.extinction : 0,
      light: underwater ? under.light : 0,
      caustics: underwater ? under.caustics : 0,
      fogEdge: fog.edge,
      seabed: water?.seabed.visible ?? false,
    },
  }));
  engine.overlayLines.push(
    () =>
      `env ${timeOfDay.format()}  ${weather.kind}${weather.settled() ? '' : ` (${Math.round(weather.blend * 100)}%)`}  night ${sky.night.toFixed(2)}  wet ${weather.wetness.toFixed(2)}  fog ${(sky.fogDensity * 1000).toFixed(2)}/km  key ${sky.moonKey ? 'moon' : 'sun'} ${sky.keyIntensity.toFixed(2)}`,
  );

  return {
    shared,
    weather,
    sky,
    attachVehicles(manager: VehicleManager): void {
      vehicles = manager;
      beams = manager.enableHeadlights(camera);
    },
    attachWater(scene: WaterScene): void {
      water = scene;
    },
    get underwater(): boolean {
      return underwater;
    },
  };
}

/**
 * Where rain lands below a point: roofs, roads, vehicles (null over nothing streamed, and over
 * the water: the harbour bed under it is not where rain splashes).
 */
function createGroundAt(physics: Engine['physics']): (x: number, y: number, z: number) => number | null {
  const hit = createRayHit();
  return (x, y, z) => (physics.castRay(x, y, z, 0, -1, 0, 80, hit, RAIN_GROUND) ? hit.y : null);
}
