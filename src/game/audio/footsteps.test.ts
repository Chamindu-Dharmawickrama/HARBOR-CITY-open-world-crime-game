import { describe, expect, it } from 'vitest';
import { FOOTSTEP_VARIANTS_PER_SOLE } from '../../audio/synth/foley-sounds';
import { Animator, emptyAnimatorInput, type AnimatorInput } from '../../characters/anim/animator';
import { buildClipLibrary } from '../../characters/anim/clip-library';
import { Pose } from '../../characters/anim/pose';
import { ANIMATION_CLIPS, PROCEDURAL_MOTION } from '../../content/animations';
import { AUDIO_TUNING } from '../../content/audio';
import type { NpcCharacter } from '../../characters/npc/npc-character';
import { knownBug } from '../../core/testing/known-bug';
import { GroundSurface } from '../../world/gen/types';
import { footDown, footstepSurface, Footsteps, type StepSound } from './footsteps';

const library = buildClipLibrary(ANIMATION_CLIPS, PROCEDURAL_MOTION);
const DT = 1 / 60;

function angleX(pose: Pose, bone: 'upperLegL' | 'upperLegR'): number {
  const [x, , , w] = pose.quat(bone);
  return (2 * Math.atan2(x, w) * 180) / Math.PI;
}

interface Heard extends StepSound {
  /** Left thigh minus right thigh pitch when the step played (< 0: left leg ahead). */
  legs: number;
  time: number;
}

interface Walk {
  speed: number;
  seconds: number;
  mode?: AnimatorInput['mode'];
  crouched?: boolean;
  npc?: boolean;
  surface?: number;
  wet?: boolean;
  /** Frames between updates (distance LOD of far NPCs). */
  stride?: number;
}

/** Drives one animated character at a constant speed and records the steps it makes. */
function walk(w: Walk): Heard[] {
  const animator = new Animator(library);
  const input = emptyAnimatorInput();
  input.speed = w.speed;
  input.mode = w.mode ?? 'ground';
  input.crouched = w.crouched ?? false;
  const pose = new Pose();
  const heard: Heard[] = [];
  let time = 0;
  const steps = new Footsteps(
    (s) => {
      heard.push({ ...s, legs: angleX(pose, 'upperLegL') - angleX(pose, 'upperLegR'), time });
      return true;
    },
    () => w.surface ?? GroundSurface.sidewalk,
    () => w.wet ?? false,
    AUDIO_TUNING,
  );
  const stride = w.stride ?? 1;
  let pending = 0;
  for (let frame = 0; time < w.seconds; frame++) {
    time += DT;
    pending += DT;
    if (frame % stride === 0) {
      animator.update(input, pending, pose);
      pending = 0;
    }
    steps.update(null, null, [], 0, 0);
    steps.feet(w.npc ? 7 : -1, animator, w.speed, 0, 0, 0, w.npc ?? false);
  }
  return heard;
}

describe('footDown', () => {
  it('reports the foot whose contact the phase passed', () => {
    expect(footDown(0.9, 0.05)).toBe(0);
    expect(footDown(0.4, 0.55)).toBe(1);
    expect(footDown(0.45, 0.5)).toBe(1);
    expect(footDown(0.95, 0)).toBe(0);
    expect(footDown(0.1, 0.3)).toBe(-1);
    expect(footDown(0.3, 0.3)).toBe(-1);
  });

  it('does not count a contact twice (half-open interval)', () => {
    expect(footDown(0, 0.1)).toBe(-1);
    expect(footDown(0.5, 0.7)).toBe(-1);
  });

  it('takes the later contact when a long frame passes both', () => {
    expect(footDown(0.4, 0.05)).toBe(0);
    expect(footDown(0.9, 0.6)).toBe(1);
  });
});

describe('Footsteps', () => {
  it('step at the animation cadence: two per cycle of the walk, run and sprint clips', () => {
    const cases: [speed: number, clip: 'walk' | 'run' | 'sprint'][] = [
      [1.4, 'walk'],
      [4.6, 'run'],
      [7.2, 'sprint'],
    ];
    for (const [speed, clip] of cases) {
      const seconds = 12;
      const heard = walk({ speed, seconds });
      const expected = (2 * seconds) / library[clip].duration;
      expect(Math.abs(heard.length - expected), clip).toBeLessThanOrEqual(1.5);
    }
  });

  it('sound when that foot lands: alternate feet, the stepping leg ahead of the other', () => {
    for (const speed of [1.2, 1.6, 3, 4.6, 6, 7.2]) {
      const heard = walk({ speed, seconds: 6 });
      expect(heard.length).toBeGreaterThan(6);
      for (let i = 1; i < heard.length; i++) expect(heard[i].foot).not.toBe(heard[i - 1].foot);
      for (const step of heard) {
        // (Running, the swinging thigh is already near vertical when the other foot lands.)
        if (step.foot === 0) expect(step.legs, `left at ${speed} m/s`).toBeLessThan(-5);
        else expect(step.legs, `right at ${speed} m/s`).toBeGreaterThan(5);
      }
    }
  });

  it('keep the even rhythm of the clip (no stride-length drift)', () => {
    const heard = walk({ speed: 4.6, seconds: 8 });
    const half = library.run.duration / 2;
    for (let i = 2; i < heard.length; i++)
      expect(Math.abs(heard[i].time - heard[i - 1].time - half)).toBeLessThanOrEqual(DT + 1e-9);
  });

  it('follow distant NPCs animated every few frames', () => {
    const heard = walk({ speed: 1.4, seconds: 12, npc: true, stride: 3 });
    expect(Math.abs(heard.length - 24 / library.walk.duration)).toBeLessThanOrEqual(1.5);
  });

  it('are silent standing, in the air and below the shuffle speed', () => {
    expect(walk({ speed: 0, seconds: 5 })).toHaveLength(0);
    expect(walk({ speed: 0.2, seconds: 5 })).toHaveLength(0);
    expect(walk({ speed: 4.6, seconds: 5, mode: 'air' })).toHaveLength(0);
    expect(walk({ speed: 4.6, seconds: 5, mode: 'climb' })).toHaveLength(0);
  });

  it('choose the walking or running set and a level by gait', () => {
    const level = (steps: Heard[]): number => steps.reduce((sum, s) => sum + s.gain, 0) / steps.length;
    const walking = walk({ speed: 1.6, seconds: 6 });
    const running = walk({ speed: 4.6, seconds: 6 });
    const sprinting = walk({ speed: 7.2, seconds: 6 });
    const crouching = walk({ speed: 1.8, seconds: 6, crouched: true });
    expect(walking.every((s) => s.gait === 'walk')).toBe(true);
    expect(running.every((s) => s.gait === 'run')).toBe(true);
    expect(sprinting.every((s) => s.gait === 'run')).toBe(true);
    expect(crouching.every((s) => s.gait === 'walk')).toBe(true);
    expect(crouching.length).toBeGreaterThan(6);
    expect(level(crouching)).toBeLessThan(level(walking));
    expect(level(walking)).toBeLessThan(level(running));
    expect(level(running)).toBeLessThan(level(sprinting));
  });

  it('vary: never the same variant twice in a row, spread pitch and level, shoes per person', () => {
    const n = FOOTSTEP_VARIANTS_PER_SOLE;
    const player = walk({ speed: 4.6, seconds: 10 });
    for (let i = 1; i < player.length; i++) expect(player[i].variant).not.toBe(player[i - 1].variant);
    expect(player.every((s) => s.variant >= 0 && s.variant < n)).toBe(true);
    expect(new Set(player.map((s) => s.variant)).size).toBe(n);
    const rates = player.map((s) => s.rate);
    expect(Math.max(...rates) - Math.min(...rates)).toBeGreaterThan(0.03);
    expect(Math.max(...rates)).toBeLessThan(1.06);
    expect(Math.min(...rates)).toBeGreaterThan(0.93);
    const gains = player.map((s) => s.gain);
    expect(Math.max(...gains) / Math.min(...gains)).toBeGreaterThan(1.1);
    // NPC 7 hashes to hard soles at the tuned share; its variants stay in the hard-sole range.
    const npc = walk({ speed: 1.6, seconds: 6, npc: true });
    const range = new Set(npc.map((s) => Math.floor(s.variant / n)));
    expect(range.size).toBe(1);
  });

  it('sound like the ground underfoot', () => {
    expect(walk({ speed: 1.6, seconds: 2, surface: GroundSurface.grass })[0].surface).toBe('grass');
    expect(walk({ speed: 1.6, seconds: 2, surface: GroundSurface.gravel })[0].surface).toBe('gravel');
    expect(walk({ speed: 1.6, seconds: 2, surface: GroundSurface.steel })[0].surface).toBe('metal');
    expect(walk({ speed: 1.6, seconds: 2, surface: GroundSurface.asphalt })[0].surface).toBe('hard');
    expect(walk({ speed: 1.6, seconds: 2, surface: GroundSurface.sidewalk, wet: true })[0].surface).toBe(
      'wet',
    );
    expect(footstepSurface(GroundSurface.grass, true)).toBe('grass');
    expect(footstepSurface(-1, false)).toBe('hard');
  });

  it('stroke while swimming', () => {
    const strokes = walk({ speed: 1.7, seconds: 8, mode: 'swim' });
    expect(strokes.length).toBeGreaterThan(8);
    expect(strokes.every((s) => s.surface === 'swim')).toBe(true);
  });

  knownBug('REG-A06: the nearest walkers are heard, whatever their place in the list', () => {
    const animator = new Animator(library);
    const input = emptyAnimatorInput();
    input.speed = 1.4;
    const pose = new Pose();
    // Twenty people in a row, the farthest first; everyone is within earshot.
    const people = Array.from(
      { length: 20 },
      (_, i) =>
        ({
          entity: i + 1,
          alive: true,
          seat: null,
          ragdoll: null,
          knockedDown: false,
          animator,
          motor: { speed: 1.4 },
          interpolated: { x: 20 - i, y: 0, z: 0 },
        }) as unknown as NpcCharacter,
    );
    const heard = new Set<number>();
    const steps = new Footsteps(
      (s) => heard.add(s.x).size > 0,
      () => GroundSurface.sidewalk,
      () => false,
      { ...AUDIO_TUNING, footstepRange: 25 },
    );
    for (let i = 0; i < 180; i++) {
      animator.update(input, DT, pose);
      steps.update(null, null, people, 0, 0);
    }
    const nearest = Array.from({ length: AUDIO_TUNING.footstepNpcs }, (_, i) => i + 1);
    expect([...heard].sort((a, b) => a - b)).toEqual(nearest);
  });
});
