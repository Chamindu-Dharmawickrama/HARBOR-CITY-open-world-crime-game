import * as THREE from 'three';
import { EventBus, type GameEvents } from '../../core/events';
import { DEFAULT_BINDINGS } from '../../core/input/bindings';
import { InputSystem } from '../../core/input/input-system';
import { VirtualInputDevice } from '../../core/input/virtual-device';
import { FIXED_STEP_SECONDS, GameLoop } from '../../core/loop';
import { Profiler } from '../../core/profiler';
import { RngStreams } from '../../core/rng';
import { SimClock } from '../../core/sim-clock';
import { TimeOfDay } from '../../core/time-of-day';
import { CommandRegistry } from '../../debug/command-registry';
import { ProbeRegistry } from '../../debug/probe-registry';
import { Scheduler } from '../../ecs/scheduler';
import { createTransformSnapshotSystem } from '../../ecs/transform';
import { World } from '../../ecs/world';
import { PhysicsWorld } from '../../physics/physics-world';
import type { Rapier } from '../../physics/rapier';
import { createPhysicsStepSystem, createRigidBodySyncSystem } from '../../physics/rigid-body-sync';
import { getQuality, type QualityPresetName } from '../../rendering/quality';
import { createRenderObjectSyncSystem } from '../../rendering/render-sync';
import type { Engine } from '../engine';
import { parseUrlParams } from '../url-params';

export interface HeadlessOptions {
  seed?: number;
  preset?: QualityPresetName;
  /** Pictures drawn per second. The simulation always takes 60 steps per second. */
  hz?: number;
  /** 1 = normal, 0.25 = the slow motion of the weapon wheel. */
  timeScale?: number;
  /** Hour of the day. */
  hour?: number;
}

/** The engine without a browser: the parts that run the simulation, and a loop that a test drives. */
export interface HeadlessEngine {
  /**
   * What the scene set-ups get. It holds the simulation, the scene and the camera; parts that need a
   * page (canvas, menus, sound) are missing, so only set-ups that do without them can be used.
   */
  readonly engine: Engine;
  readonly virtualInput: VirtualInputDevice;
  /** Called after every fixed step, when its events have been delivered. */
  readonly afterStep: (() => void)[];
  /** Runs pictures until at least `seconds` of simulated time have passed. */
  run(seconds: number): void;
}

/**
 * Builds the engine for tests in Node. The loop is the game's `GameLoop`, and one step and one picture
 * do the same as in `createEngine()` (input, clock, systems by phase, event bus, destroyed entities).
 * `system-order.ts` keeps the order of the systems equal to the running game's.
 */
export function createHeadlessEngine(rapier: Rapier, options: HeadlessOptions = {}): HeadlessEngine {
  const params = parseUrlParams(`?test=1&seed=${options.seed ?? 7}&preset=${options.preset ?? 'medium'}`);
  const bus = new EventBus<GameEvents>();
  const physics = new PhysicsWorld(rapier);
  const world = new World(1 << 14);
  const scheduler = new Scheduler(new Profiler());
  const clock = new SimClock(FIXED_STEP_SECONDS);
  const timeOfDay = new TimeOfDay(options.hour ?? 10);
  const virtualInput = new VirtualInputDevice();
  const input = new InputSystem([virtualInput], DEFAULT_BINDINGS);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 800);
  const gfx = {
    scene,
    camera,
    settings: getQuality(params.preset),
    drawingBufferSize: { width: 1920, height: 1080, pixelRatio: 1 },
    viewWidth: 1920,
    viewHeight: 1080,
    addWarmUp: () => undefined,
  };

  scheduler
    .addFixed({ name: 'timeOfDay', phase: 'input', fixedUpdate: (ctx) => timeOfDay.advance(ctx.dt) })
    .addFixed(createTransformSnapshotSystem(world))
    .addFixed(createPhysicsStepSystem(physics))
    .addFixed(createRigidBodySyncSystem(world))
    .addRender(createRenderObjectSyncSystem(world));

  const afterStep: (() => void)[] = [];
  const loop = new GameLoop(
    {
      beginFrame: () => input.update(),
      fixedUpdate: (dt) => {
        input.beginFixedStep();
        clock.advance();
        scheduler.runFixed({ dt, tick: clock.tick, time: clock.time });
        bus.flush();
        world.flushDestroyed();
        for (const hook of afterStep) hook();
      },
      renderUpdate: (alpha, frameSeconds) => scheduler.runRender({ alpha, frameSeconds, time: clock.time }),
      onError: (error) => {
        throw error;
      },
    },
    { request: () => 0, cancel: () => undefined },
  );
  loop.timeScale = options.timeScale ?? 1;
  // Pictures fall halfway between two steps, as they do on average. Exactly on a step, a tiny rounding
  // error would decide whether a picture shows the state before or after it.
  loop.accumulator.accumulator = FIXED_STEP_SECONDS / 2;

  const engine = {
    params,
    bus,
    rngs: new RngStreams(params.seed),
    gfx,
    physics,
    world,
    virtualInput,
    input,
    scheduler,
    clock,
    timeOfDay,
    loop,
    commands: new CommandRegistry(),
    probes: new ProbeRegistry(),
    overlayLines: [],
    frameHooks: [],
  };

  const frameMs = 1000 / (options.hz ?? 60);
  let frames = 0;
  loop.tick(0);
  return {
    engine: engine as unknown as Engine,
    virtualInput,
    afterStep,
    run(seconds) {
      const end = clock.time + seconds - 1e-6;
      while (clock.time < end) loop.tick(++frames * frameMs);
    },
  };
}
