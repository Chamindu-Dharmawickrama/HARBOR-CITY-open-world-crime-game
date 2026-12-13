import * as THREE from 'three';
import { CommandError, numberArg } from '../../debug/command-registry';
import { emptyLocation } from '../../police/lane-router';
import { buildMapData, type MapLabel } from '../../ui/map/map-data';
import { MapOverlay } from '../../ui/map/map-overlay';
import { rasterizeMap } from '../../ui/map/map-painter';
import { MapScreen, type MapInput } from '../../ui/map/map-screen';
import { Minimap } from '../../ui/map/minimap';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { CityDef } from '../../world/gen/types';
import type { CityLayout } from '../../world/gen/types';
import type { Engine } from '../engine';
import type { HostedScreen, MenuHost } from '../menu-host';
import type { ActivityBlip, ActivityHandle } from './activity-setup';
import type { EconomyHandle } from './economy-setup';
import type { EnemyHandle } from './enemy-setup';
import type { MissionHandle } from './mission-setup';
import type { PlayerHandle } from './player-setup';
import type { PoliceHandle } from './police-setup';

/** Map raster resolution (metres per pixel). */
const MAP_MPP = 1.5;
/** GPS: recompute after this long when the player moved (s), lane search radius (m), A* budget. */
const ROUTE_INTERVAL = 1.2;
const ROUTE_MOVE = 10;
const ROUTE_LOCATE = 80;
const ROUTE_BUDGET = 20000;
/** The waypoint clears within this distance (m). */
const WAYPOINT_ARRIVE = 18;
/** Minimap rim distance on foot, and how it widens with speed (m per m/s, cap). */
const RADAR_FOOT = 120;
const RADAR_PER_SPEED = 4;
const RADAR_MAX = 280;
/** Units and hostiles show within this range (m). */
const BLIP_RANGE = 400;

export interface MapHandle {
  readonly overlay: MapOverlay;
  readonly minimap: Minimap;
  readonly screen: MapScreen;
  /** Opens the full map (pause menu button, map action). */
  open(): void;
  /** The minimap turns with the camera (setting) or keeps north up. */
  rotates: boolean;
  setWaypoint(point: { x: number; z: number } | null): void;
}

/**
 * The radar and the full map: the city pre-rendered once from the layout, blips for places,
 * services, story missions, the objective, police and hostiles, the police search area, and
 * the GPS route (lane A*) to the objective or the player's waypoint.
 */
export function setupMap(
  engine: Engine,
  city: CityDef,
  layout: CityLayout,
  handle: PlayerHandle,
  driving: PlayerVehicleController,
  enemies: EnemyHandle,
  police: PoliceHandle,
  missions: MissionHandle | null,
  economy: EconomyHandle | null,
  host: MenuHost,
  activities: ActivityHandle | null = null,
): MapHandle {
  const { gfx, scheduler, commands, probes, input, root } = engine;
  const { player } = handle;
  const labels: MapLabel[] = city.districts.map((d) => ({
    text: d.name.toUpperCase(),
    x: d.island.center[0],
    z: d.island.center[1],
  }));
  const data = buildMapData(layout, city.bounds, labels);
  const raster = rasterizeMap(data, MAP_MPP);
  const overlay = new MapOverlay();
  const minimap = new Minimap(root, raster, city.bounds, MAP_MPP);

  // ---- waypoint, GPS route ---------------------------------------------------------------------------
  const router = police.router;
  const net = router.net;
  const from = emptyLocation();
  const to = emptyLocation();
  const lanes: number[] = [];
  let routeTimer = 0;
  let routeFromX = Infinity;
  let routeFromZ = Infinity;
  let routeTarget: { x: number; z: number } | null = null;
  let routes = 0;
  let routeFailed = false;
  const setWaypoint = (point: { x: number; z: number } | null): void => {
    overlay.waypoint = point ? { x: point.x, z: point.z } : null;
    routeTimer = 0;
    screen.invalidate();
  };
  /** Lane points from distance `s0` to `s1` along a lane. */
  const addLane = (lane: number, s0: number, s1: number): void => {
    const range = net.pointRange(lane);
    let along = 0;
    let px = net.pointX(range.start);
    let pz = net.pointZ(range.start);
    for (let i = 0; i < range.count; i++) {
      const x = net.pointX(range.start + i);
      const z = net.pointZ(range.start + i);
      along += Math.hypot(x - px, z - pz);
      px = x;
      pz = z;
      if (along < s0) continue;
      if (along > s1) break;
      overlay.addRoutePoint(x, z);
    }
  };
  const buildRoute = (x: number, z: number, hx: number, hz: number, tx: number, tz: number): void => {
    overlay.clearRoute();
    routes++;
    routeFailed = true;
    const located =
      router.locate(x, z, ROUTE_LOCATE, from, hx, hz, false) || router.locate(x, z, ROUTE_LOCATE, from);
    if (!located || !router.locate(tx, tz, ROUTE_LOCATE * 2, to)) return;
    if (!router.route(from.lane, to.lane, lanes, ROUTE_BUDGET)) return;
    routeFailed = false;
    overlay.addRoutePoint(x, z);
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      addLane(lane, i === 0 ? from.s : 0, i === lanes.length - 1 ? to.s : Infinity);
    }
    overlay.addRoutePoint(tx, tz);
  };

  // ---- the full map -------------------------------------------------------------------------------------
  const screen = new MapScreen(
    root,
    raster,
    data,
    MAP_MPP,
    {
      setWaypoint,
      close: () => host.close(),
    },
    overlay,
  );
  const mapInput: MapInput = { panX: 0, panY: 0, zoom: 0, select: false };
  const mapScreen: HostedScreen = {
    name: 'map',
    element: screen.element,
    show: () => screen.setOpen(true, overlay.player.x, overlay.player.z),
    hide: () => screen.setOpen(false),
    back: () => true,
    navigable: false,
    update: (dt) => {
      mapInput.panX = input.axis('moveX');
      mapInput.panY = -input.axis('moveY');
      mapInput.zoom = input.axis('flyY');
      mapInput.select = input.pressedThisFrame('menuAccept');
      screen.update(dt, mapInput);
      if (input.pressedThisFrame('menuBack')) host.close();
    },
  };
  const open = (): void => host.open(mapScreen);

  // ---- every frame: overlay, radar, map action ---------------------------------------------------------
  const camera = gfx.camera;
  const forward = new THREE.Vector3();
  const heading = new THREE.Vector3();
  const handleOut: MapHandle = {
    overlay,
    minimap,
    screen,
    open,
    rotates: true,
    setWaypoint,
  };
  const addActivity = (kind: ActivityBlip, x: number, z: number): void => overlay.add(kind, x, z);
  const fill = (): void => {
    overlay.begin();
    if (activities && !missions?.busy()) activities.blips(addActivity);
    for (const s of police.services)
      overlay.add(
        s.def.kind === 'hospital' ? 'hospital' : s.def.kind === 'station' ? 'station' : 'freshCoat',
        s.x,
        s.z,
      );
    if (economy) {
      for (const s of economy.shops) overlay.add(s.def.kind === 'arms' ? 'arms' : 'clothes', s.x, s.z);
      for (const s of economy.safehouses) {
        overlay.add('safehouse', s.door.x, s.door.z, true);
        if (s.bay) overlay.add('garage', s.bay.x, s.bay.z);
      }
    }
    if (missions) {
      if (!missions.busy())
        for (const m of missions.board.available) overlay.add('mission', m.place.x, m.place.z, true);
      const o = missions.runner.objective;
      if (missions.runner.running && o.target) overlay.add('objective', o.target.x, o.target.z, true);
    }
    const px = overlay.player.x;
    const pz = overlay.player.z;
    const range2 = BLIP_RANGE * BLIP_RANGE;
    const near = (x: number, z: number): boolean => (x - px) ** 2 + (z - pz) ** 2 < range2;
    for (const c of police.manager.cars) {
      const p = c.vehicle.view.root.position;
      if (near(p.x, p.z)) overlay.add('police', p.x, p.z);
    }
    for (const h of police.manager.helis)
      if (near(h.flight.pos.x, h.flight.pos.z)) overlay.add('police', h.flight.pos.x, h.flight.pos.z);
    for (const e of police.officers.enemies) {
      if (!e.alive) continue;
      const p = e.npc.view.root.position;
      if (near(p.x, p.z)) overlay.add('police', p.x, p.z);
    }
    for (const e of enemies.manager.enemies) {
      if (!e.fighting) continue;
      const p = e.npc.view.root.position;
      if (near(p.x, p.z)) overlay.add('enemy', p.x, p.z);
    }
    const w = police.wanted;
    const s = overlay.search;
    s.active = w.level > 0 && !w.seen;
    if (s.active) {
      s.x = w.lastKnown.x;
      s.z = w.lastKnown.z;
      s.radius = w.searchRadius;
    }
  };
  let radarRadius = RADAR_FOOT;
  scheduler.addRender({
    name: 'map',
    phase: 'ui',
    renderUpdate: (ctx) => {
      const dt = ctx.frameSeconds;
      // The map action opens / closes the full map (not over another screen or the console).
      if (input.pressedThisFrame('map') && !engine.consoleOpen) {
        if (host.current === mapScreen) host.close();
        else if (!host.isOpen && player.alive && !handle.flying()) open();
      }
      // The player (or their vehicle).
      const v = driving.vehicle;
      let speed = 0;
      if (v && driving.busy) {
        const r = v.view.root;
        overlay.player.x = r.position.x;
        overlay.player.z = r.position.z;
        heading.set(0, 0, 1).applyQuaternion(r.quaternion);
        overlay.player.heading = Math.atan2(heading.x, heading.z);
        speed = Math.abs(v.sim.speed);
      } else {
        const p = player.motor.position;
        overlay.player.x = p.x;
        overlay.player.z = p.z;
        overlay.player.heading = player.motor.yaw;
      }
      fill();
      // Waypoint reached?
      const wp = overlay.waypoint;
      if (wp && Math.hypot(wp.x - overlay.player.x, wp.z - overlay.player.z) < WAYPOINT_ARRIVE)
        setWaypoint(null);
      // GPS: the objective while a mission runs, else the waypoint.
      const o = missions?.runner.running ? missions.runner.objective.target : null;
      const target = o ?? overlay.waypoint;
      if (!target) {
        if (overlay.routeCount > 0) overlay.clearRoute();
        routeTarget = null;
      } else {
        routeTimer -= dt;
        const changed = !routeTarget || routeTarget.x !== target.x || routeTarget.z !== target.z;
        const moved = Math.hypot(overlay.player.x - routeFromX, overlay.player.z - routeFromZ) > ROUTE_MOVE;
        if (changed || (routeTimer <= 0 && moved)) {
          routeTimer = ROUTE_INTERVAL;
          routeTarget = { x: target.x, z: target.z };
          routeFromX = overlay.player.x;
          routeFromZ = overlay.player.z;
          const h = overlay.player.heading;
          buildRoute(overlay.player.x, overlay.player.z, Math.sin(h), Math.cos(h), target.x, target.z);
        }
      }
      // Radar: wider when fast; turns with the camera unless north-up.
      const goal = Math.min(RADAR_MAX, RADAR_FOOT + speed * RADAR_PER_SPEED);
      radarRadius += (goal - radarRadius) * Math.min(1, dt * 1.5);
      camera.getWorldDirection(forward);
      const rotation = handleOut.rotates ? Math.atan2(-forward.x, -forward.z) : 0;
      minimap.setVisible(!host.isOpen && !handle.flying());
      minimap.draw(overlay, radarRadius, rotation, dt);
    },
  });

  // ---- debug surface ----------------------------------------------------------------------------------
  commands.register({
    name: 'waypoint',
    usage: 'waypoint [x z | clear]',
    help: 'Sets (or clears) the map waypoint; no arguments: 300 m ahead of the player',
    run: (args) => {
      if (args[0] === 'clear') {
        setWaypoint(null);
        return 'Waypoint cleared.';
      }
      let x: number;
      let z: number;
      if (args.length >= 2) {
        x = numberArg(args, 0, 'x', 0);
        z = numberArg(args, 1, 'z', 0);
      } else {
        const h = overlay.player.heading;
        x = overlay.player.x + Math.sin(h) * 300;
        z = overlay.player.z + Math.cos(h) * 300;
      }
      if (!Number.isFinite(x) || !Number.isFinite(z)) throw new CommandError('x and z must be numbers.');
      setWaypoint({ x, z });
      return `Waypoint at (${x.toFixed(0)}, ${z.toFixed(0)}).`;
    },
  });
  probes.register('map', () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < overlay.count; i++) {
      const k = overlay.blips[i].kind;
      counts[k] = (counts[k] ?? 0) + 1;
    }
    return {
      raster: { width: raster.width, height: raster.height, mpp: MAP_MPP },
      open: host.current === mapScreen,
      view: { ...screen.view },
      minimap: { ...minimap.view, visible: !minimap.element.hidden, rotates: handleOut.rotates },
      player: { ...overlay.player },
      blips: counts,
      waypoint: overlay.waypoint ? { ...overlay.waypoint } : null,
      route: { points: overlay.routeCount, lanes: lanes.length, failed: routeFailed, computed: routes },
      search: { ...overlay.search },
    };
  });
  return handleOut;
}
