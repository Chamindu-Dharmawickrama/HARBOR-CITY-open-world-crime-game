import type { AudioEngine } from '../../audio/audio-engine';
import { STORY_ENDING } from '../../content/missions/catalog';
import { cloneBindings } from '../../core/input/bindings';
import type { SaveSlot } from '../../save/save-game';
import { ActivityIndicator } from '../../ui/hud/activity-indicator';
import { WeaponWheel, type WheelEntry } from '../../ui/hud/weapon-wheel';
import { exitGame } from '../../ui/exit-game';
import { GameMenu } from '../../ui/menus/game-menu';
import { StoryCompleteScreen } from '../../ui/screens/story-complete';
import type { SettingsModel } from '../../ui/menus/settings-panel';
import type { ChunkStreamer } from '../../world/streaming/chunk-streamer';
import type { PlayerVehicleController } from '../../vehicles/player/player-vehicle-controller';
import type { Engine } from '../engine';
import type { FeltForces } from '../felt-forces';
import type { HostedScreen, MenuHost } from '../menu-host';
import type { SaveService } from '../save-service';
import { audioPanelModel } from './audio-setup';
import type { CombatHandle } from './combat-setup';
import type { EconomyHandle } from './economy-setup';
import type { MapHandle } from './map-setup';
import { MISSION_FLOW, type MissionHandle } from './mission-setup';
import type { PlayerHandle } from './player-setup';

/** Simulation speed while the weapon wheel is open. */
const WHEEL_TIME_SCALE = 0.25;
/** Mouse look (radians) that moves the wheel pointer by one wheel radius. */
const WHEEL_MOUSE_RADIANS = 0.25;
/** "Loading area…" shows while less than this share of the wanted world is ready. */
const STREAMING_SHOWN_BELOW = 0.85;

export interface MenuSceneDeps {
  readonly host: MenuHost;
  readonly handle: PlayerHandle;
  readonly driving: PlayerVehicleController;
  readonly forces: FeltForces;
  readonly combat: CombatHandle;
  readonly audio: AudioEngine;
  readonly streamer: ChunkStreamer;
  readonly map: MapHandle;
  readonly missions: MissionHandle | null;
  readonly economy: EconomyHandle | null;
  readonly saves: SaveService | null;
  /** Starts a new game (save scene). */
  readonly newGame: (() => void) | null;
}

export interface MenuHandle {
  readonly pause: GameMenu;
  /** A title menu exists (normal play with saves). */
  readonly hasTitle: boolean;
  readonly wheel: WeaponWheel;
  readonly activity: ActivityIndicator;
  /** Shows the title menu (boot, quit to title). */
  showTitle(): void;
}

/**
 * Menus over the city: the pause menu (resume, map, load, settings with gameplay / graphics /
 * audio / controls tabs, stats, respawn, quit to title), the title menu (continue, new game,
 * load, settings, exit game), the settings applied live, the weapon wheel (slow motion while held) and
 * the activity indicator ("Saving…", "Loading area…").
 */
export function setupMenus(engine: Engine, deps: MenuSceneDeps): MenuHandle {
  const { scheduler, probes, input, root, settings, params } = engine;
  const { host, handle, driving, forces, combat, map, missions, economy, saves } = deps;
  const { player } = handle;

  // ---- settings applied to the game --------------------------------------------------------------
  settings.onChange((s) => {
    const g = s.gameplay;
    driving.manualGearbox = g.manualGearbox;
    driving.crashInjuries = g.crashInjuries;
    driving.chase.tilt = g.cameraTilt;
    driving.chase.fieldOfView = handle.camera.orbit.fieldOfView = g.fieldOfView;
    forces.shake.amount = g.cameraShake;
    forces.rumble.on = g.vibration;
    combat.player.options.lockOn = g.lockOn;
    combat.player.options.softAssist = g.aimAssist;
    map.rotates = g.minimapRotates;
    if (missions) {
      missions.options.subtitles = g.subtitles;
      missions.options.hints = g.hints;
    }
  });
  const settingsModel: SettingsModel = {
    getGameplay: () => ({ ...settings.current.gameplay }),
    setGameplay: (gameplay) => settings.update((s) => ({ ...s, gameplay: { ...gameplay } })),
    getGraphics: () => ({ ...settings.current.graphics }),
    setGraphics: (graphics) => {
      const before = settings.current.graphics;
      settings.update((s) => ({ ...s, graphics: { ...graphics } }));
      if (
        before.resolutionScale !== graphics.resolutionScale ||
        before.viewDistance !== graphics.viewDistance
      )
        engine.applyGraphics();
    },
    activePreset: () => engine.gfx.settings.name,
    presetPinned: () => params.presetExplicit,
  };
  const controlsModel = {
    getBindings: () => cloneBindings(settings.current.bindings),
    setBindings: (map: Parameters<typeof cloneBindings>[0]) =>
      settings.update((s) => ({ ...s, bindings: cloneBindings(map) })),
    getControls: () => ({ ...settings.current.controls }),
    setControls: (controls: typeof settings.current.controls) =>
      settings.update((s) => ({ ...s, controls: { ...controls } })),
    resetDefaults: () => settings.resetControls(),
  };
  const missionTotal = missions?.board.missions.length ?? 0;

  // ---- pause menu ----------------------------------------------------------------------------------
  const pause = new GameMenu(
    root,
    'pause',
    {
      resume: () => host.close(),
      openMap: () => map.open(),
      respawn: () => player.respawn(),
      quitToTitle: saves && deps.newGame ? () => showTitle() : undefined,
    },
    {
      controls: controlsModel,
      audio: audioPanelModel(engine, deps.audio),
      settings: settingsModel,
      slots: saves ? saves.slotsModel('load', missionTotal, () => host.close()) : null,
      stats: economy ? () => economy.statLines() : null,
    },
  );
  const menuBack = (menu: GameMenu): boolean => {
    if (menu.controls.isListening) return false;
    if (menu.currentPage !== 'main') {
      menu.show('main');
      return false;
    }
    return menu.variant === 'pause';
  };
  const pauseScreen: HostedScreen = {
    name: 'pause',
    element: pause.element,
    show: () => pause.setOpen(true),
    hide: () => pause.setOpen(false),
    back: () => menuBack(pause),
    get navigable() {
      return !pause.controls.isListening;
    },
  };
  host.setPauseScreen(pauseScreen);

  // ---- title menu (built when first shown: tests without it see one set of settings controls) -----------
  let titleScreen: HostedScreen | null = null;
  let title: GameMenu | null = null;
  let continueSlot: SaveSlot | null = null;
  const hasTitle = saves !== null && deps.newGame !== null;
  const buildTitle = (): HostedScreen | null => {
    if (titleScreen) return titleScreen;
    const newGame = deps.newGame;
    if (!saves || !newGame) return null;
    const t = new GameMenu(
      root,
      'title',
      {
        continueGame: () => {
          if (!continueSlot) return;
          void saves.load(continueSlot).then(() => {
            if (saves.lastStatus === 'Game loaded.') host.close();
          });
        },
        newGame: () => {
          newGame();
          host.close();
        },
        exitGame,
      },
      {
        controls: controlsModel,
        audio: audioPanelModel(engine, deps.audio),
        settings: settingsModel,
        slots: saves.slotsModel('load', missionTotal, () => host.close()),
        stats: null,
      },
    );
    title = t;
    titleScreen = {
      name: 'title',
      element: t.element,
      show: () => {
        t.setOpen(true);
        t.setContinue(null);
        continueSlot = null;
        void saves.store.latest().then((latest) => {
          if (!latest?.summary || !t.isOpen) return;
          continueSlot = latest.slot;
          t.setContinue(`Continue — ${latest.summary.location || 'Harbor City'}`);
        });
      },
      hide: () => t.setOpen(false),
      back: () => menuBack(t),
      get navigable() {
        return !t.controls.isListening;
      },
    };
    return titleScreen;
  };
  const showTitle = (): void => {
    const screen = buildTitle();
    if (screen) host.open(screen);
  };

  // ---- the end card: after the last story mission's pass card, back to free roam -----------------------
  const finalMission = missions?.board.missions.at(-1)?.id ?? null;
  let ending: StoryCompleteScreen | null = null;
  let endingIn = -1;
  let endings = 0;
  engine.bus.on('mission:passed', ({ mission, job }) => {
    if (!job && mission === finalMission) endingIn = MISSION_FLOW.passCard + 0.5;
  });
  scheduler.addRender({
    name: 'storyEnding',
    phase: 'ui',
    renderUpdate: (ctx) => {
      if (endingIn < 0 || host.isOpen) return;
      endingIn -= ctx.frameSeconds;
      if (endingIn > 0) return;
      endingIn = -1;
      ending ??= new StoryCompleteScreen(
        root,
        STORY_ENDING,
        () => (economy ? economy.statLines() : []),
        () => host.close(),
      );
      endings++;
      host.open(ending);
    },
  });
  probes.register('ending', () => ({
    shown: endings,
    open: ending?.visible ?? false,
    pending: endingIn >= 0,
  }));

  // ---- weapon wheel (held; slow motion; mouse or right stick points) ---------------------------------
  const wheel = new WeaponWheel(root);
  const entries: WheelEntry[] = [];
  const look = { x: 0, y: 0 };
  let savedScale = 1;
  const inventory = combat.player.inventory;
  const openWheel = (): void => {
    entries.length = 0;
    for (const w of inventory.weapons) {
      const melee = w.def.kind === 'melee';
      entries.push({
        id: w.def.id,
        name: w.def.name,
        ammo: melee ? '' : `${w.mag} / ${inventory.reserve(w.def.ammo)}`,
        usable: inventory.usable(w),
      });
    }
    wheel.show(entries, inventory.current.def.id);
    input.lookHeld = true;
    input.takeHeldLook(look);
    savedScale = engine.loop.timeScale;
    engine.loop.timeScale = Math.min(savedScale, WHEEL_TIME_SCALE);
    handle.setUiOpen(true);
  };
  const closeWheel = (equip: boolean): void => {
    if (!wheel.isOpen) return;
    const chosen = wheel.selected;
    wheel.hide();
    input.lookHeld = false;
    input.takeHeldLook(look);
    engine.loop.timeScale = savedScale;
    handle.setUiOpen(host.isOpen);
    if (equip && chosen?.usable) inventory.equip(chosen.id);
  };
  scheduler.addRender({
    name: 'weaponWheel',
    phase: 'ui',
    renderUpdate: () => {
      const canWheel =
        !host.isOpen &&
        !engine.consoleOpen &&
        player.alive &&
        !player.cuffed &&
        !player.placing &&
        !driving.busy &&
        !handle.flying();
      if (!wheel.isOpen) {
        if (canWheel && player.controlsEnabled && input.pressedThisFrame('weaponWheel')) openWheel();
        return;
      }
      if (!canWheel) {
        closeWheel(false);
        return;
      }
      input.takeHeldLook(look);
      wheel.point(
        look.x / WHEEL_MOUSE_RADIANS,
        -look.y / WHEEL_MOUSE_RADIANS,
        input.axis('lookX'),
        -input.axis('lookY'),
      );
      if (!input.down('weaponWheel')) closeWheel(true);
    },
  });

  // ---- activity indicator -----------------------------------------------------------------------------
  const activity = new ActivityIndicator(root);
  engine.bus.on('game:saved', () => activity.saving());
  // Streaming is checked a few times a second (progress() walks every chunk).
  let streaming = false;
  let streamCheck = 0;
  scheduler.addRender({
    name: 'activity',
    phase: 'ui',
    renderUpdate: (ctx) => {
      streamCheck -= ctx.frameSeconds;
      if (streamCheck <= 0) {
        streamCheck = 0.25;
        streaming = deps.streamer.progress() < STREAMING_SHOWN_BELOW;
      }
      activity.update(player.placing || streaming, ctx.frameSeconds);
    },
  });

  probes.register('menu', () => ({
    open: host.isOpen,
    screen: host.current?.name ?? null,
    page: host.current === titleScreen && title ? title.currentPage : pause.currentPage,
    tab: host.current === titleScreen && title ? title.currentTab : pause.currentTab,
    listening: pause.controls.isListening,
    opened: host.opened,
    paused: engine.loop.isPaused,
    wheel: {
      open: wheel.isOpen,
      selected: wheel.selected?.id ?? null,
      entries: entries.map((e) => e.id),
      timeScale: engine.loop.timeScale,
    },
    activity: activity.label,
    continueSlot,
    focused: (document.activeElement as HTMLElement | null)?.dataset['testid'] ?? null,
  }));

  return { pause, hasTitle, wheel, activity, showTitle };
}
