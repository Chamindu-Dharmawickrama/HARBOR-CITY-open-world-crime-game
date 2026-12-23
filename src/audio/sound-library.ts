import { Rng } from '../core/rng';
import { DRUM_KITS, DRUM_VOICES, renderDrum } from './music/drum-kits';
import { WhiteNoise } from './synth/dsp';
import type { SoundBank } from './sound-bank';
import {
  HORN_KINDS,
  renderBird,
  renderDog,
  renderFoghorn,
  renderGull,
  renderHorn,
  renderThunder,
} from './synth/call-sounds';
import {
  FOOTSTEP_GAITS,
  FOOTSTEP_SOLES,
  FOOTSTEP_SURFACES,
  FOOTSTEP_VARIANTS_PER_SOLE,
  renderCuffs,
  renderFootstep,
  renderLanding,
  renderSplash,
  renderStarter,
  renderSwimStroke,
} from './synth/foley-sounds';
import {
  renderConcreteHit,
  renderDoor,
  renderTrunkLid,
  renderTrunkThump,
  renderFleshHit,
  renderGlass,
  renderMetalImpact,
  renderMetalPing,
  renderTyreBurst,
} from './synth/impact-sounds';
import { LOOP_SOUNDS, renderLoop } from './synth/loop-sounds';
import { renderUiSound, UI_SOUNDS } from './synth/ui-sounds';
import {
  renderExplosion,
  renderGunshot,
  renderPunch,
  renderWhoosh,
  type GunshotRecipe,
} from './synth/weapon-sounds';

/** One-shots render at 44.1 kHz; long noisy loops at 32 kHz (half the memory, nothing audible lost). */
export const ONE_SHOT_RATE = 44100;
export const LOOP_RATE = 32000;

/**
 * Renders every sound the game plays into `bank` (names below). Deterministic from `seed`.
 *
 *   gunshot:<weapon>  explosion  explosion:small  swing  whizz  punch  punch:heavy
 *   metal:small|medium|large  glass  concrete  ricochet  ping  flesh  tyreBurst  door
 *   step:<surface>:<gait> (soft soles, then hard)  swim  landing  splash  starter  cuffs
 *   bird  gull  foghorn  dog  thunder:near  thunder:far  horn:<kind>  ui:<cue>
 *   loop:<kind>  drum:<kit>:<voice>  noise (2 s of white noise for voices)
 */
export function renderSoundLibrary(
  bank: SoundBank,
  seed: number,
  gunshots: Readonly<Record<string, GunshotRecipe>>,
): void {
  const rng = new Rng(seed);
  const sr = ONE_SHOT_RATE;
  const add = (name: string, variants: number, render: () => Float32Array): void => {
    for (let i = 0; i < variants; i++) bank.add(name, render(), sr);
  };
  for (const [id, recipe] of Object.entries(gunshots))
    add(`gunshot:${id}`, 3, () => renderGunshot(recipe, sr, rng));
  add('explosion', 2, () => renderExplosion(sr, rng, 1));
  add('explosion:small', 2, () => renderExplosion(sr, rng, 0.5));
  add('swing', 2, () => renderWhoosh(sr, rng, 0.28, 500, 2200));
  add('whizz', 3, () => renderWhoosh(sr, rng, 0.16, 4200, 1500));
  add('punch', 2, () => renderPunch(sr, rng, false));
  add('punch:heavy', 2, () => renderPunch(sr, rng, true));
  add('metal:small', 2, () => renderMetalImpact(sr, rng, 0.35));
  add('metal:medium', 3, () => renderMetalImpact(sr, rng, 0.65));
  add('metal:large', 2, () => renderMetalImpact(sr, rng, 1));
  add('glass', 3, () => renderGlass(sr, rng));
  add('concrete', 3, () => renderConcreteHit(sr, rng, false));
  add('ricochet', 3, () => renderConcreteHit(sr, rng, true));
  add('ping', 2, () => renderMetalPing(sr, rng));
  add('flesh', 3, () => renderFleshHit(sr, rng));
  add('tyreBurst', 1, () => renderTyreBurst(sr, rng));
  add('door', 2, () => renderDoor(sr, rng));
  add('trunkThump', 3, () => renderTrunkThump(sr, rng));
  add('trunkOpen', 1, () => renderTrunkLid(sr, rng, true));
  add('trunkShut', 1, () => renderTrunkLid(sr, rng, false));
  for (const surface of FOOTSTEP_SURFACES)
    for (const gait of FOOTSTEP_GAITS)
      for (const sole of FOOTSTEP_SOLES)
        add(`step:${surface}:${gait}`, FOOTSTEP_VARIANTS_PER_SOLE, () =>
          renderFootstep(surface, gait, sole, sr, rng),
        );
  add('swim', 3, () => renderSwimStroke(sr, rng));
  add('landing', 2, () => renderLanding(sr, rng));
  add('splash', 2, () => renderSplash(sr, rng));
  add('starter', 1, () => renderStarter(sr, rng));
  add('cuffs', 1, () => renderCuffs(sr, rng));
  add('bird', 4, () => renderBird(sr, rng));
  add('gull', 3, () => renderGull(sr, rng));
  add('foghorn', 2, () => renderFoghorn(sr, rng));
  add('dog', 3, () => renderDog(sr, rng));
  add('thunder:near', 2, () => renderThunder(sr, rng, true));
  add('thunder:far', 2, () => renderThunder(sr, rng, false));
  for (const kind of HORN_KINDS) add(`horn:${kind}`, 1, () => renderHorn(kind, sr, rng));
  for (const cue of UI_SOUNDS) add(`ui:${cue}`, 1, () => renderUiSound(cue, sr));
  for (const kit of DRUM_KITS)
    for (const voice of DRUM_VOICES) add(`drum:${kit}:${voice}`, 1, () => renderDrum(kit, voice, sr, rng));
  const noise = new WhiteNoise(rng.nextU32());
  const white = new Float32Array(2 * sr);
  for (let i = 0; i < white.length; i++) white[i] = noise.next() * 0.5;
  bank.add('noise', white, sr);
  for (const kind of LOOP_SOUNDS)
    bank.add(`loop:${kind}`, renderLoop(kind, LOOP_RATE, rng, kind === 'static' ? 2 : 6), LOOP_RATE);
}
