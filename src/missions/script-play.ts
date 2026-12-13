import { EventBus, type GameEvents } from '../core/events';
import type { MissionDef, StepDef } from './mission-def';
import { MissionRunner } from './mission-runner';
import type { MissionPlace } from './mission-world';
import { ScriptWorld } from './script-world';

/**
 * Headless play-through for content tests: a scripted world where the player does what each
 * objective asks (drives to the place, kills the targets, collects the pickups, presses the use
 * key, follows the race checkpoints).
 */

const DT = 1 / 60;

export interface PlayResult {
  readonly state: string;
  readonly money: number;
  readonly retries: number;
  readonly bonuses: number;
  readonly raceResult: number;
  readonly log: readonly string[];
}

/**
 * Plays a mission in a scripted world by doing what each objective asks. With `failAt` ≥ 0 the
 * mission is failed on reaching that step and retried from its checkpoint.
 */
export function playThrough(
  def: MissionDef,
  places: ReadonlyMap<string, MissionPlace>,
  failAt: number,
  start?: { x: number; z: number },
): PlayResult {
  const world = new ScriptWorld(places.values());
  const bus = new EventBus<GameEvents>();
  const runner = new MissionRunner(world, bus);
  const first = places.get(def.start);
  world.me.x = start?.x ?? first?.x ?? 0;
  world.me.z = start?.z ?? first?.z ?? 0;
  world.me.y = first?.y ?? 0;
  runner.start(def);
  let failed = false;
  for (let tick = 0; tick < 60 * 60 * 10 && runner.state === 'running'; tick++) {
    const step = runner.step as StepDef;
    if (!failed && runner.index === failAt) {
      failed = true;
      runner.fail('Scripted failure.');
      runner.retry();
      continue;
    }
    act(step, world, runner);
    world.advance(DT);
    runner.tick(DT);
    world.me.used = false;
    bus.flush();
  }
  return {
    state: runner.state,
    money: world.money,
    retries: runner.retries,
    bonuses: runner.bonuses,
    raceResult: runner.raceResult,
    log: world.log,
  };
}

/** Does what one objective asks, a little each tick. */
export function act(step: StepDef, w: ScriptWorld, runner: MissionRunner): void {
  const me = w.me;
  switch (step.kind) {
    case 'goTo': {
      if (step.mode === 'vehicle' && !me.inVehicle) w.enterVehicle(null);
      if (step.mode === 'foot' && me.inVehicle) w.exitVehicle();
      w.movePlayerTo(step.place ?? step.actor ?? '');
      if (step.use !== undefined) me.used = true;
      break;
    }
    case 'race': {
      const at = runner.objective.target;
      if (!me.inVehicle) w.enterVehicle(null);
      if (at) {
        w.movePlayer(at.x, at.z);
        me.y = at.y;
      }
      break;
    }
    case 'enter':
      if (me.vehicle !== step.vehicle) {
        w.exitVehicle();
        w.enterVehicle(step.vehicle);
      }
      break;
    case 'steal':
      w.enterVehicle(null);
      break;
    case 'exit':
      w.exitVehicle();
      break;
    case 'deliver':
      if (me.vehicle !== step.vehicle) {
        w.exitVehicle();
        w.enterVehicle(step.vehicle);
      }
      w.movePlayerTo(step.place);
      break;
    case 'kill': {
      let left = step.count ?? Infinity;
      for (const t of step.targets)
        for (const id of w.members(t)) {
          if (left <= 0 || !w.actor(id)?.present) continue;
          w.setActor(id, { alive: false });
          left--;
        }
      break;
    }
    case 'chase': {
      const s = w.actor(step.vehicle);
      if (!s?.present) break;
      w.movePlayer(s.x + 10, s.z);
      w.setActor(step.vehicle, { health: step.disableAt });
      break;
    }
    case 'escort': {
      const s = w.actor(step.vehicle);
      if (s?.present) w.movePlayer(s.x + 15, s.z, s.speed);
      break;
    }
    case 'follow': {
      const s = w.actor(step.target);
      if (s?.present) w.movePlayer(s.x + (step.minDistance + step.maxDistance) / 2, s.z);
      break;
    }
    case 'collect':
      for (const id of step.pickups) if (w.actor(id)?.present) w.setActor(id, { collected: true });
      break;
    case 'evade':
      w.heatLevel = 0;
      break;
    case 'talk':
    case 'wait':
    case 'survive':
    case 'until':
      break;
  }
}
