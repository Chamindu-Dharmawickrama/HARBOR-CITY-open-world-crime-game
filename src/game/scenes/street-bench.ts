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
/** `panic`: a burst of this length every few seconds (s). */
const BURST = 0.4;
const BURST_EVERY = 3;

/**
 * Benchmark driver for the `street` scenario: free roam at street level downtown at midday. The
 * invulnerable player sprints along sidewalk routes between downtown corners (through the normal
 * input path; the camera turns to steer), with traffic, pedestrians, the HUD and minimap active.
 *
 * With `shooting` it is the `panic` scenario: the same walk with bursts from a submachine gun along the
 * street. People flee, are hit and fall, drivers flee or leave their cars. The police stay away: they
 * have a scenario of their own.
 */
export function createStreetBench(
  engine: Engine,
  handle: PlayerHandle,
  nav: SidewalkNav,
  shooting: boolean,
): RenderSystem {
  const { commands, virtualInput } = engine;
  const route: number[] = [];
  let time = 0;
  let started = false;
  let goal = 0;
  let step = 0;
  let stuck = 0;
  let burst = 0;
  let firing = false;

  /** Holds the trigger for `BURST` seconds every `BURST_EVERY`. */
  function shoot(seconds: number): void {
    burst = (burst + seconds) % BURST_EVERY;
    const fire = burst > BURST_EVERY - BURST;
    if (fire !== firing) virtualInput.mouseButton(0, fire);
    firing = fire;
  }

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
        if (shooting) {
          commands.execute('police off');
          commands.execute('give smg 999');
          commands.execute('weapon smg');
        }
        plan();
        virtualInput.keyDown('KeyW');
        virtualInput.keyDown('ShiftLeft');
      }
      if (!started) return;
      if (shooting) shoot(ctx.frameSeconds);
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
