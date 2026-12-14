import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import { DRUM_KITS, DRUM_VOICES, renderDrum } from '../music/drum-kits';
import { renderImpulseResponse, REVERB_SPACES } from '../mix/impulse-response';
import {
  HORN_KINDS,
  renderBird,
  renderDog,
  renderFoghorn,
  renderGull,
  renderHorn,
  renderThunder,
} from './call-sounds';
import { rms } from './dsp';
import {
  FOOTSTEP_GAITS,
  FOOTSTEP_SOLES,
  FOOTSTEP_SURFACES,
  renderCuffs,
  renderFootstep,
  renderLanding,
  renderSplash,
  renderStarter,
  renderSwimStroke,
} from './foley-sounds';
import {
  renderConcreteHit,
  renderDoor,
  renderFleshHit,
  renderGlass,
  renderMetalImpact,
  renderMetalPing,
  renderTyreBurst,
} from './impact-sounds';
import { LOOP_SOUNDS, renderLoop } from './loop-sounds';
import { renderUiSound, UI_SOUNDS } from './ui-sounds';
import {
  renderExplosion,
  renderGunshot,
  renderPunch,
  renderWhoosh,
  type GunshotRecipe,
} from './weapon-sounds';

const SR = 16000;
const PISTOL: GunshotRecipe = { crack: 0.2, body: 900, punch: 0.5, tail: 0.3, brightness: 3500, mech: 0.6 };

function check(name: string, render: (rng: Rng) => Float32Array): void {
  it(`${name}: deterministic, finite, normalised and audible`, () => {
    const a = render(new Rng(name));
    const b = render(new Rng(name));
    expect(a.length).toBeGreaterThan(10);
    expect(a).toEqual(b);
    let peak = 0;
    for (let i = 0; i < a.length; i++) {
      if (!Number.isFinite(a[i])) throw new Error(`${name}: NaN at ${i}`);
      peak = Math.max(peak, Math.abs(a[i]));
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.3);
    expect(rms(a)).toBeGreaterThan(0.001);
  });
}

describe('sound recipes', () => {
  check('gunshot', (rng) => renderGunshot(PISTOL, SR, rng));
  check('explosion', (rng) => renderExplosion(SR, rng, 1));
  check('whoosh', (rng) => renderWhoosh(SR, rng, 0.3, 400, 1600));
  check('punch', (rng) => renderPunch(SR, rng, true));
  check('metal light', (rng) => renderMetalImpact(SR, rng, 0.2));
  check('metal heavy', (rng) => renderMetalImpact(SR, rng, 1));
  check('glass', (rng) => renderGlass(SR, rng));
  check('ricochet', (rng) => renderConcreteHit(SR, rng, true));
  check('metal ping', (rng) => renderMetalPing(SR, rng));
  check('flesh', (rng) => renderFleshHit(SR, rng));
  check('tyre burst', (rng) => renderTyreBurst(SR, rng));
  check('door', (rng) => renderDoor(SR, rng));
  for (const surface of FOOTSTEP_SURFACES)
    for (const gait of FOOTSTEP_GAITS)
      for (const sole of FOOTSTEP_SOLES)
        check(`footstep ${surface} ${gait} ${sole}`, (rng) => renderFootstep(surface, gait, sole, SR, rng));
  check('swim stroke', (rng) => renderSwimStroke(SR, rng));
  check('landing', (rng) => renderLanding(SR, rng));
  check('splash', (rng) => renderSplash(SR, rng));
  check('starter', (rng) => renderStarter(SR, rng));
  check('cuffs', (rng) => renderCuffs(SR, rng));
  check('bird', (rng) => renderBird(SR, rng));
  check('gull', (rng) => renderGull(SR, rng));
  check('foghorn', (rng) => renderFoghorn(SR, rng));
  check('dog', (rng) => renderDog(SR, rng));
  check('thunder near', (rng) => renderThunder(SR, rng, true));
  check('thunder far', (rng) => renderThunder(SR, rng, false));
  for (const kind of HORN_KINDS) check(`horn ${kind}`, (rng) => renderHorn(kind, SR, rng));
  for (const kind of LOOP_SOUNDS) check(`loop ${kind}`, (rng) => renderLoop(kind, SR, rng, 2));
  for (const kit of DRUM_KITS)
    for (const voice of DRUM_VOICES) check(`drum ${kit} ${voice}`, (rng) => renderDrum(kit, voice, SR, rng));
  for (const kind of UI_SOUNDS) check(`ui ${kind}`, () => renderUiSound(kind, SR));

  it('makes loops seamless (no jump at the seam)', () => {
    const loop = renderLoop('rain', SR, new Rng(5), 2);
    const seam = Math.abs(loop[0] - loop[loop.length - 1]);
    expect(seam).toBeLessThan(0.5);
    expect(loop.length).toBe(2 * SR);
  });
});

describe('impulse responses', () => {
  it('decay, differ per space and are deterministic', () => {
    const lengths: Record<string, number> = {};
    for (const space of REVERB_SPACES) {
      const [l, r] = renderImpulseResponse(space, SR, 99);
      expect(l.length).toBe(r.length);
      expect(renderImpulseResponse(space, SR, 99)[0]).toEqual(l);
      const tenth = Math.floor(l.length / 10);
      expect(rms(l, 0, tenth)).toBeGreaterThan(rms(l, l.length - tenth) * 10);
      expect(l).not.toEqual(r);
      lengths[space] = l.length;
    }
    expect(lengths['tunnel']).toBeGreaterThan(lengths['street'] ?? Infinity);
    expect(lengths['street']).toBeGreaterThan(lengths['interior'] ?? Infinity);
  });
});
