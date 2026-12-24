import { describe, expect, it } from 'vitest';
import type { BoneName } from '../rig/skeleton-def';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { CRAWL_STRIDE, LYING_FIGURES } from '../../content/figures';
import { buildClipLibrary } from './clip-library';
import { synthesizeFigure } from './figure';
import { Pose } from './pose';
import { poseJoints } from './pose-fk';

const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);

describe('figures', () => {
  it('put hands and feet where they belong', () => {
    for (const spec of PROCEDURAL_MOTION.figures ?? [])
      expect(synthesizeFigure(spec).maxError, spec.name).toBeLessThan(0.02);
  });

  it('people on the ground lie on it, not in it', () => {
    const pose = new Pose();
    for (const { name } of LYING_FIGURES) {
      const clip = library[name];
      let lowest = Infinity;
      let where = '';
      for (let i = 0; i < 40; i++) {
        clip.sample((i / 40) * clip.duration, pose);
        for (const [bone, p] of Object.entries(poseJoints(pose).position)) {
          if (bone === 'root' || p.y >= lowest) continue;
          lowest = p.y;
          where = `${name}: ${bone} at ${(i / 40).toFixed(2)}`;
        }
      }
      expect(lowest, where).toBeGreaterThan(0.015);
      expect(lowest, where).toBeLessThan(0.1);
    }
  });

  it('the figure for the other side is its mirror image', () => {
    const [left, right] = [new Pose(), new Pose()];
    for (const name of ['lieHurt', 'frontHurt', 'crawl'])
      for (let t = 0; t < 1; t += 0.13) {
        library[`${name}L`].sample(t * library[`${name}L`].duration, left);
        library[`${name}R`].sample(t * library[`${name}R`].duration, right);
        const [a, b] = [poseJoints(left).position, poseJoints(right).position];
        for (const [bone, p] of Object.entries(a)) {
          const twin = bone.endsWith('L')
            ? `${bone.slice(0, -1)}R`
            : bone.endsWith('R')
              ? `${bone.slice(0, -1)}L`
              : bone;
          const q = b[twin as BoneName];
          expect(Math.hypot(p.x + q.x, p.y - q.y, p.z - q.z), `${name} ${bone}`).toBeLessThan(1e-3);
        }
      }
  });

  it('a crawling body pulls itself along on forearms that stay in their place', () => {
    const clip = library.crawlL;
    const pose = new Pose();
    const at = (t: number): { y: number; z: number } => {
      clip.sample(t * clip.duration, pose);
      const p = poseJoints(pose).position.handL;
      return { y: p.y, z: p.z + t * CRAWL_STRIDE };
    };
    const start = at(0.02);
    for (let t = 0.05; t < 0.6; t += 0.05) {
      expect(Math.abs(at(t).z - start.z), `at ${t.toFixed(2)}`).toBeLessThan(0.02);
      expect(at(t).y).toBeLessThan(0.07);
    }
  });
});
