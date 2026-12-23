import { fnv1a32 } from '../../core/hash';
import type { ActionClip } from '../../characters/anim/animator';
import { createCameraCollision } from '../../characters/player/physics-queries';
import type { MissionRunner } from '../../missions/mission-runner';
import type { MissionStage } from '../../missions/mission-stage';
import { characterFill } from '../../rendering/materials/character-material';
import { CutsceneOverlay, emptyCutsceneState } from '../../ui/hud/cutscene-overlay';
import type { Engine } from '../engine';
import { CutsceneCamera } from './cutscene-camera';
import type { PlayerHandle } from './player-setup';

export const CUTSCENE = {
  /** Holding the skip key this long ends the scene (s). */
  skipHold: 0.7,
  /** Choice cards take no key in their first moment on screen (s): one pressed for the fight still lands. */
  choiceGuard: 0.5,
  /** Fades (s): to black, and up from it. */
  fadeOut: 0.45,
  fadeIn: 0.9,
  /** Someone speaking makes a gesture this often (s), each about this long (s). */
  gestureEvery: 2.6,
  gestureSeconds: 1.9,
  /** Fill light on faces during a scene. */
  fill: 0.3,
} as const;

const GESTURES: readonly ActionClip[] = ['talkOpen', 'talkBeat', 'talkPoint'];

/** The hand gesture that goes with a line: a shrug for a question, else varied by the text. */
export function gestureFor(text: string, index: number): ActionClip {
  if (index === 0 && text.trimEnd().endsWith('?')) return 'talkShrug';
  return GESTURES[(fnv1a32(text) + index) % GESTURES.length];
}

/** What cutscenes need from the missions. */
export interface CutsceneDeps {
  readonly runner: MissionRunner;
  readonly stage: MissionStage;
  readonly handle: PlayerHandle;
  /** Puts the player's weapon away, or back in the hand. */
  readonly holster: (on: boolean) => void;
  /** Name of the key bound to an action ("Space"). */
  readonly keyName: (action: string) => string;
}

/**
 * Plays the story's cutscenes on screen: the camera follows the runner's shots, the player is
 * held still and safe, bars and fades go over the picture, holding the skip key ends the scene and
 * the choice cards take their keys. Also gives story characters hand gestures while they speak, in
 * and out of cutscenes.
 */
export function setupCutscenes(engine: Engine, deps: CutsceneDeps): { readonly state: () => object } {
  const { bus, gfx, input, physics, root, scheduler, probes } = engine;
  const { runner, stage, handle } = deps;
  const overlay = new CutsceneOverlay(root);
  const camera = new CutsceneCamera(gfx.camera, createCameraCollision(physics), (id, out) =>
    stage.shotPoint(id, out),
  );
  const state = emptyCutsceneState();
  let held = 0;
  /** The skip key must be let go once before it counts (it is also the jump key). */
  let released = false;
  let choiceTime = 0;
  let scenes = 0;
  let skipped = 0;
  let shownShots = 0;
  let lastSerial = -1;

  bus.on('mission:scene', ({ on }) => {
    handle.setSceneLock(on);
    if (on) {
      scenes++;
      released = false;
    } else stage.freePlayer();
    held = 0;
  });

  scheduler.addFixed({
    name: 'cutsceneInput',
    phase: 'input',
    fixedUpdate: (ctx) => {
      stage.chose = -1;
      // A choice is made over a beaten man: the weapon stays out for that.
      deps.holster(runner.cut !== null && !runner.objective.choice);
      if (runner.objective.choice) {
        choiceTime += ctx.dt;
        if (choiceTime < CUTSCENE.choiceGuard) return;
        if (input.pressed('choiceA')) stage.chose = 0;
        else if (input.pressed('choiceB')) stage.chose = 1;
        return;
      }
      choiceTime = 0;
      if (!runner.canSkipScene) {
        held = 0;
        return;
      }
      const down = input.down('skipScene');
      if (!down) released = true;
      held = down && released ? held + ctx.dt : 0;
      if (held < CUTSCENE.skipHold) return;
      held = 0;
      released = false;
      if (runner.skipScene()) skipped++;
    },
  });

  // ---- gestures ----------------------------------------------------------------------------------
  const talk = { speaker: '', text: '', left: 0, next: 0, index: 0 };
  bus.on('dialogue:line', ({ speaker, text, seconds, muffled }) => {
    talk.speaker = muffled ? '' : speaker;
    talk.text = text;
    talk.left = seconds;
    talk.next = 0.1;
    talk.index = 0;
  });
  bus.on('dialogue:stopped', () => {
    talk.speaker = '';
  });
  scheduler.addFixed({
    name: 'talkGestures',
    phase: 'gameplay',
    fixedUpdate: (ctx) => {
      if (!talk.speaker) return;
      talk.left -= ctx.dt;
      talk.next -= ctx.dt;
      if (talk.left < 0.9) {
        talk.speaker = '';
        return;
      }
      if (talk.next > 0) return;
      talk.next = CUTSCENE.gestureEvery;
      const clip = gestureFor(talk.text, talk.index++);
      stage.gesture(talk.speaker, clip, Math.min(CUTSCENE.gestureSeconds, talk.left + 0.4));
    },
  });

  // ---- the picture ---------------------------------------------------------------------------------
  scheduler.addRender({
    name: 'cutsceneCamera',
    phase: 'camera',
    renderUpdate: (ctx) => {
      const cut = runner.cut;
      if (cut && !handle.flying()) {
        if (camera.update(cut)) handle.presentation.cameraTooClose = false;
        if (cut.serial !== lastSerial) {
          lastSerial = cut.serial;
          shownShots++;
        }
      }
      const dt = ctx.frameSeconds;
      characterFill.value = cut ? CUTSCENE.fill : 0;
      const target = cut?.black === true ? 1 : 0;
      if (cut && cut.shot === null && target === 1 && cut.time < 0.1) state.black = 1;
      else if (target > state.black) state.black = Math.min(1, state.black + dt / CUTSCENE.fadeOut);
      else state.black = Math.max(0, state.black - dt / CUTSCENE.fadeIn);
      state.on = cut !== null;
      state.mask = cut?.shot?.mask ?? '';
      state.skipKey = runner.canSkipScene ? deps.keyName('skipScene') : '';
      state.skip = held / CUTSCENE.skipHold;
      const choice = runner.objective.choice;
      if (!choice) state.choice = null;
      else if (!state.choice)
        state.choice = {
          question: choice.question,
          options: choice.options.map((o, i) => ({
            key: deps.keyName(i === 0 ? 'choiceA' : 'choiceB'),
            label: o.label,
            detail: o.detail,
          })),
        };
      overlay.update(state);
    },
  });

  const read = (): object => ({
    on: runner.cut !== null,
    serial: runner.cut?.serial ?? 0,
    time: runner.cut?.time ?? 0,
    length: runner.cut?.length ?? 0,
    camera: runner.cut?.shot?.camera.kind ?? null,
    black: state.black,
    mask: state.mask,
    canSkip: runner.canSkipScene,
    choice: runner.objective.choice
      ? {
          question: runner.objective.choice.question,
          options: runner.objective.choice.options.map((o) => o.label),
        }
      : null,
    choices: Object.fromEntries(runner.choices),
    scenes,
    skipped,
    shots: shownShots,
  });
  probes.register('cutscene', read);
  return { state: read };
}
