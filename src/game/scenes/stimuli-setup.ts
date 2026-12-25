import { StimulusBoard } from '../../ai/senses/stimulus';
import type { NpcManager } from '../../characters/npc/npc-manager';
import { STIMULI } from '../../content/senses';
import { WEAPONS } from '../../content/weapons';
import { clamp } from '../../core/math';
import type { VehicleManager } from '../../vehicles/vehicle-manager';
import type { Engine } from '../engine';

/** Change of speed (m/s) from which two things touching is heard, and from which it is a crash. */
const BUMP = 0.8;
const CRASH = 4;
/** The loudness of a rifle: other weapons are heard and feared in proportion. */
const LOUD_SHOT = 80;

/** What happens in the game becomes something people can see and hear. */
export function setupStimuli({ bus }: Engine, npcs: NpcManager, vehicles: VehicleManager): StimulusBoard {
  const board = new StimulusBoard(STIMULI);
  const melee = new Set(WEAPONS.filter((w) => w.kind === 'melee').map((w) => w.id));

  bus.on('combat:shot', ({ x, y, z, shooter, loudness }) =>
    board.raise('shot', x, y, z, { source: shooter, strength: clamp(loudness / LOUD_SHOT, 0.4, 1.5) }),
  );
  bus.on('combat:explosion', ({ x, y, z }) => board.raise('explosion', x, y, z));
  bus.on('vehicle:exploded', ({ x, y, z }) => board.raise('explosion', x, y, z));
  bus.on('vehicle:impact', ({ other, dv, x, y, z }) => {
    // Somebody run over is a matter of its own.
    if (other === 'person' || dv < BUMP) return;
    if (dv < CRASH) board.raise('bump', x, y, z);
    else board.raise('crash', x, y, z, { strength: clamp(dv / 8, 0.6, 1.5) });
  });
  bus.on('person:struck', ({ person, result, x, y, z }) => {
    if (result !== 'nudged') board.raise('struck', x, y, z, { victim: person });
  });
  bus.on('combat:hit', ({ target, attacker, weapon, x, y, z }) => {
    if (melee.has(weapon)) board.raise('fight', x, y - 1.2, z, { source: attacker, victim: target });
  });
  bus.on('vehicle:horn', ({ vehicle, siren }) => {
    const at = siren ? undefined : vehicles.byId(vehicle)?.sim.body.translation();
    if (at) board.raise('horn', at.x, at.y, at.z);
  });

  board.watch(() => {
    for (const v of vehicles.vehicles) {
      if (!v.onFire) continue;
      const { x, y, z } = v.sim.body.translation();
      board.raise('fire', x, y, z);
    }
    for (const npc of npcs.npcs) {
      if (npc.state === 'down' || npc.state === 'dead') {
        const { x, y, z } = npc.downRoot;
        board.raise('body', x, y, z, { victim: npc.entity });
        if (npc.calling) board.raise('cry', x, y, z, { source: npc.entity, victim: npc.entity });
      } else if (npc.aim.aiming && npc.aim.style !== 'unarmed' && npc.alive) {
        const { x, y, z } = npc.motor.position;
        board.raise('gun', x, y, z, { source: npc.entity });
      }
    }
  });
  return board;
}
