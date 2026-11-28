import type { RenderSystem } from '../../ecs/scheduler';
import type { Engine } from '../engine';

interface EnemyRow {
  id: number;
  state: string;
  d: number;
}

/**
 * Benchmark driver for the `combat` scenario: the combat test arena with a squad, and an
 * invulnerable player who keeps aiming at the nearest fighter and firing bursts back (through
 * the normal input path). A fresh squad arrives 25 m ahead whenever the last one is down.
 */
export function createCombatBench(engine: Engine): RenderSystem {
  const { commands, probes, virtualInput } = engine;
  let time = 0;
  let started = false;
  let next = 0;
  let firing = 0;
  return {
    name: 'benchCombat',
    phase: 'ui',
    renderUpdate: (ctx) => {
      time += ctx.frameSeconds;
      if (!started && time > 0.5) {
        started = true;
        commands.execute('god on');
        commands.execute('give rifle 999');
        commands.execute('give grenade 10');
        commands.execute('weapon rifle');
        commands.execute('arena');
        next = time + 4;
      }
      if (!started) return;
      if (firing > 0) {
        firing -= ctx.frameSeconds;
        if (firing <= 0) virtualInput.mouseButton(0, false);
      }
      if (time < next) return;
      next = time + 2.2;
      const enemies = probes.read('enemies') as { list: EnemyRow[] };
      const live = enemies.list.filter((e) => e.state !== 'dead' && e.state !== 'surrendered');
      if (live.length === 0) {
        // A fresh squad walks in (the player stays put).
        commands.execute('enemies rifleman gunman runner gunman');
        next = time + 4;
        return;
      }
      live.sort((a, b) => a.d - b.d);
      const target = live[0];
      if (!target) return;
      virtualInput.mouseButton(2, true);
      commands.execute(`aimat torso ${target.id}`);
      virtualInput.mouseButton(0, true);
      firing = 0.45;
    },
  };
}
