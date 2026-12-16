import type { ScreenMode } from '../save/settings-store';

/** The Keyboard Lock API (Chrome, Edge); missing from the DOM typings. */
interface KeyboardLock {
  lock(keys: string[]): Promise<void>;
  unlock(): void;
}

/** Escape grants no user activation; function keys and shortcuts belong to the browser. */
function opensFullscreen(event: KeyboardEvent): boolean {
  return (
    event.key !== 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey && !/^F\d+$/.test(event.key)
  );
}

/**
 * Full screen or window, as the player chose. A page cannot go full screen by itself: browsers
 * allow it only while handling a click or key press, so "full screen" takes effect at the first
 * one, and again at the next one whenever the browser has left full screen.
 *
 * While full screen, Escape is keyboard-locked where the browser supports it, so a short press
 * reaches the game (pause) and holding it leaves full screen. Elsewhere Escape leaves full screen
 * and clicking back into the game returns to it.
 *
 * Returns the setter for the setting; call it inside the click or key press that changed it.
 */
export function installScreenMode(initial: ScreenMode): (mode: ScreenMode) => void {
  let mode = initial;
  const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;

  const enter = (): void => {
    if (document.fullscreenElement || !document.fullscreenEnabled) return;
    // Refused (no user activation, e.g. a gamepad press): the next click or key press tries again.
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  };
  const leave = (): void => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
  };

  const onGesture = (event: Event): void => {
    if (mode !== 'fullscreen') return;
    // Changing screen closes an open drop-down (and the drop-down may be the screen option).
    if (event.target instanceof HTMLSelectElement) return;
    if (event instanceof KeyboardEvent && !opensFullscreen(event)) return;
    enter();
  };
  window.addEventListener('click', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) keyboard?.unlock();
    // "Window" was picked while the request was still pending.
    else if (mode === 'window') leave();
    else keyboard?.lock(['Escape']).catch(() => undefined);
  });

  return (next) => {
    if (next === mode) return;
    mode = next;
    if (mode === 'fullscreen') enter();
    else leave();
  };
}
