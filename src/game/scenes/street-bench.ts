import type { SidewalkNav } from '../../ai/pedestrians/sidewalk-nav';
import type { RenderSystem } from '../../ecs/scheduler';
import type { Engine } from '../engine';
import type { PlayerHandle } from './player-setup';

/** Downtown street corners the walk heads for in turn (x, z); each leg is a sidewalk A* route. */
const GOALS: readonly (readonly [number, number])[] = [
  [760, 300],
  [820, 620],
  [480, 700],
  [360, 380],
  [600, 180],
];
/** A route node counts as reached within this distance (m). */
const REACH = 2.5;
/** Turn rate of the steering camera (1/s). */
const TURN_RATE = 5;

/**
 * Benchmark driver for the `street` scenario: free roam at street level downtown at midday. The
 * invulnerable player sprints along sidewalk routes between downtown corners (through the normal
 * input path; the camera turns to steer), with traffic, pedestrians, the HUD and minimap active.
 */
export function createStreetBench(engine: Engine, handle: PlayerHandle, nav: SidewalkNav): RenderSystem {
  const { commands, virtualInput } = engine;
  const route: number[] = [];
  let time = 0;
  let started = false;
  let goal = 0;
  let step = 0;
  let stuck = 0;

  function plan(): void {
    const p = handle.player.motor.position;
    const from = nav.nearest(p.x, p.z, 80);
    const target = GOALS[goal % GOALS.length];
    goal++;
    const to = nav.nearest(target[0], target[1], 120);
    route.length = 0;
    step = 0;
    if (from < 0 || to < 0 || !nav.findPath(from, to, route)) route.length = 0;
  }

  return {
    name: 'benchStreet',
    phase: 'ui',
    renderUpdate: (ctx) => {
      time += ctx.frameSeconds;
      if (!started && time > 0.5) {
        started = true;
        commands.execute('god on');
        commands.execute('time 12:30 0');
        plan();
        virtualInput.keyDown('KeyW');
        virtualInput.keyDown('ShiftLeft');
      }
      if (!started) return;
      const motor = handle.player.motor;
      const p = motor.position;
      // Skip nodes already passed; a stall (a lamp post, a person) skips ahead too.
      while (step < route.length) {
        const n = route[step];
        const dx = nav.x[n] - p.x;
        const dz = nav.z[n] - p.z;
        if (dx * dx + dz * dz > REACH * REACH) break;
        step++;
      }
      stuck = motor.speed < 0.5 ? stuck + ctx.frameSeconds : 0;
      if (stuck > 1.5) {
        stuck = 0;
        step++;
      }
      if (step >= route.length) {
        plan();
        return;
      }
      const n = route[step];
      // Camera yaw 0 looks north (−Z), positive turns left: forward = (−sin yaw, −cos yaw).
      const want = Math.atan2(-(nav.x[n] - p.x), -(nav.z[n] - p.z));
      const orbit = handle.camera.orbit;
      let delta = want - orbit.yaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      orbit.yaw += delta * Math.min(1, ctx.frameSeconds * TURN_RATE);
    },
  };
}
