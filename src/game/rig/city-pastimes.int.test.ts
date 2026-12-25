import { beforeAll, describe, expect, it } from 'vitest';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { PASTIMES } from '../../content/pastimes';
import { REACTION_TABLE } from '../../content/reactions';
import { buildClipLibrary } from '../../characters/anim/clip-library';
import { given } from '../../core/testing/known-bug';
import { loadRapier, type Rapier } from '../../physics/rapier';
import { CollisionRig } from './collision-rig';
import { testCity } from './test-city';

let rapier: Rapier;
beforeAll(async () => {
  rapier = await loadRapier();
  testCity();
});

describe('REG-C06: people do things', () => {
  it('every reaction and every pastime has gestures, and every gesture is a clip', () => {
    const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
    // Whoever ignores a thing does nothing about it.
    const { ignore, ...reactions } = REACTION_TABLE;
    expect(ignore.gestures).toEqual([]);
    for (const [name, { gestures }] of [...Object.entries(reactions), ...Object.entries(PASTIMES)]) {
      expect(gestures.length, name).toBeGreaterThan(0);
      for (const gesture of gestures) expect(library[gesture], `${name}: ${gesture}`).toBeDefined();
    }
  });

  it('forty seconds of a street at noon show at least five pastimes', () => {
    const at = { x: 300, z: 200 };
    const rig = new CollisionRig(rapier, {
      ground: { kind: 'city', ...at, radius: 150 },
      population: true,
      hour: 12,
    });
    const crowd = rig.population?.crowd;
    given(crowd !== undefined, 'the streets have people');
    rig.engine.gfx.camera.position.set(at.x, 4, at.z);
    const seen = new Map<string, number>();
    rig.run(40, () => {
      if (rig.step % 60 !== 0) return;
      for (const p of crowd.peds) if (p.doing) seen.set(p.doing, (seen.get(p.doing) ?? 0) + 1);
    });
    expect(seen.size, JSON.stringify([...seen])).toBeGreaterThanOrEqual(5);
    rig.dispose();
  });
});
