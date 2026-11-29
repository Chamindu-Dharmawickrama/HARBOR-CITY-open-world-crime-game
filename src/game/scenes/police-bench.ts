import type { RenderSystem } from '../../ecs/scheduler';
import type { Engine } from '../engine';

interface TargetRow {
  id: number;
  faction: string;
  alive: boolean;
  down: boolean;
  seated: boolean;
  d: number;
}

/**
 * Benchmark driver for the `police` scenario: an invulnerable player downtown at night with heat
 * 5 — cruisers, SWAT, officers on foot, two helicopters with searchlights and a marksman. The
 * player fires back at the nearest officer now and then (the heat climbs to 6: armoured trucks).
 */
export function createPoliceBench(engine: Engine): RenderSystem {
  const { commands, probes, virtualInput } = engine;
  let time = 0;
  let started = false;
  let next = 0;
  let firing = 0;
  return {
    name: 'benchPolice',
    phase: 'ui',
    renderUpdate: (ctx) => {
      time += ctx.frameSeconds;
      if (!started && time > 0.5) {
        started = true;
        commands.execute('god on');
        commands.execute('time 21:30 0');
        commands.execute('give rifle 999');
        commands.execute('weapon rifle');
        commands.execute('heat 5');
        next = time + 6;
      }
      if (!started) return;
      if (firing > 0) {
        firing -= ctx.frameSeconds;
        if (firing <= 0) {
          virtualInput.mouseButton(0, false);
          virtualInput.mouseButton(2, false);
        }
      }
      if (time < next) return;
      next = time + 2.6;
      const targets = probes.read('targets') as TargetRow[];
      const officer = targets.find(
        (t) => t.faction === 'police' && t.alive && !t.down && !t.seated && t.d < 45,
      );
      if (!officer) return;
      virtualInput.mouseButton(2, true);
      commands.execute(`aimat torso ${officer.id}`);
      virtualInput.mouseButton(0, true);
      firing = 0.4;
    },
  };
}
