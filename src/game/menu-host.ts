import type { RenderSystem } from '../ecs/scheduler';
import { emptyMenuInput, MenuNavigator } from '../ui/menus/menu-navigator';
import type { Engine } from './engine';
import type { PlayerHandle } from './scenes/player-setup';

/** A full-screen menu or screen the host can show (pause menu, map, shop, safehouse, title). */
export interface HostedScreen {
  readonly name: string;
  /** Root of the screen's DOM (gamepad / keyboard navigation runs inside it). */
  readonly element: HTMLElement;
  show(): void;
  hide(): void;
  /** The pause / back action: go back a page (false) or close (true). */
  back(): boolean;
  /** Menu navigation through its controls (false: the screen reads input itself, like the map). */
  readonly navigable: boolean;
  /** Every frame while open. */
  update?(dt: number): void;
}

/**
 * Shows one screen at a time over the game: pauses the simulation, frees the mouse pointer and
 * stops the player; closing resumes and locks the pointer again. Routes the pause action (back /
 * close, or open the pause menu), opens the pause menu when the pointer lock is lost, and drives
 * gamepad / keyboard navigation of the open screen.
 */
export class MenuHost {
  private screen: HostedScreen | null = null;
  private pauseScreen: HostedScreen | null = null;
  private readonly navigator = new MenuNavigator();
  private readonly menuInput = emptyMenuInput();
  /** Screens opened since boot (probe). */
  opened = 0;

  constructor(
    private readonly engine: Engine,
    private readonly handle: PlayerHandle,
  ) {
    engine.pauseAction = () => {
      if (this.screen) {
        if (this.screen.back()) this.close();
      } else if (this.pauseScreen) this.open(this.pauseScreen);
      else engine.setPaused(!engine.loop.isPaused);
    };
    document.addEventListener('pointerlockchange', () => {
      const km = engine.keyboardMouse;
      if (!km.pointerLocked && !engine.consoleOpen && !handle.flying() && !this.screen && this.pauseScreen)
        this.open(this.pauseScreen);
    });
  }

  /** The screen the pause action opens. */
  setPauseScreen(screen: HostedScreen): void {
    this.pauseScreen = screen;
  }

  get current(): HostedScreen | null {
    return this.screen;
  }

  get isOpen(): boolean {
    return this.screen !== null;
  }

  /** Shows a screen (replacing the open one). */
  open(screen: HostedScreen): void {
    if (this.screen === screen) return;
    const previous = this.screen;
    if (previous) {
      previous.hide();
      this.engine.bus.emitNow('menu:closed', { menu: previous.name });
    }
    this.screen = screen;
    this.opened++;
    this.navigator.reset();
    screen.show();
    if (!previous) {
      this.handle.setUiOpen(true);
      this.engine.setPaused(true);
      this.engine.keyboardMouse.exitPointerLock();
    }
    this.engine.bus.emitNow('menu:opened', { menu: screen.name });
  }

  /** Closes the open screen and resumes play. */
  close(relock = true): void {
    const screen = this.screen;
    if (!screen) return;
    this.screen = null;
    this.navigator.reset();
    screen.hide();
    this.handle.setUiOpen(false);
    this.engine.setPaused(false);
    this.engine.input.clearPending();
    if (relock && !this.engine.params.test) this.engine.keyboardMouse.requestPointerLock();
    this.engine.bus.emitNow('menu:closed', { menu: screen.name });
  }

  createSystem(): RenderSystem {
    const input = this.engine.input;
    const m = this.menuInput;
    return {
      name: 'menus',
      phase: 'ui',
      renderUpdate: (ctx) => {
        const screen = this.screen;
        if (!screen) return;
        screen.update?.(ctx.frameSeconds);
        if (!screen.navigable || this.engine.consoleOpen) return;
        m.up = input.pressedThisFrame('menuUp');
        m.down = input.pressedThisFrame('menuDown');
        m.left = input.pressedThisFrame('menuLeft');
        m.right = input.pressedThisFrame('menuRight');
        m.accept = input.pressedThisFrame('menuAccept');
        m.back = input.pressedThisFrame('menuBack');
        if (this.navigator.step(screen.element, m) && this.screen === screen && screen.back()) this.close();
      },
    };
  }
}
