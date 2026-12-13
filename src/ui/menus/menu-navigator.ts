/** Menu input for one frame (pressed this frame), from the game's menu actions. */
export interface MenuInput {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  accept: boolean;
  back: boolean;
}

export function emptyMenuInput(): MenuInput {
  return { up: false, down: false, left: false, right: false, accept: false, back: false };
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled])';
const CURRENT = 'hc-nav-current';

function visible(el: HTMLElement): boolean {
  if (el.closest('[hidden]')) return false;
  return el.getClientRects().length > 0;
}

/**
 * Gamepad / keyboard navigation for DOM menus: up / down (and left / right outside sliders) move
 * the focus through the visible controls of the open screen in document order, left / right
 * step a slider or a select, accept clicks the focused button or toggles a checkbox, back is
 * reported to the caller. The focused control also gets the `hc-nav-current` class (visible
 * focus for gamepad users).
 */
export class MenuNavigator {
  private current: HTMLElement | null = null;

  /** Returns true when back was pressed (the caller goes back a page or closes). */
  step(root: HTMLElement, input: MenuInput): boolean {
    if (input.back) return true;
    const any = input.up || input.down || input.left || input.right || input.accept;
    if (!any) return false;
    const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(visible);
    if (items.length === 0) return false;
    const active = document.activeElement;
    let at = active instanceof HTMLElement ? items.indexOf(active) : -1;
    if (at < 0 && this.current) at = items.indexOf(this.current);
    const el = at >= 0 ? items[at] : null;
    if (el && (input.left || input.right) && this.adjust(el, input.right ? 1 : -1)) return false;
    if (input.accept) {
      if (el) this.activate(el);
      else this.focus(items[0]);
      return false;
    }
    const delta = input.up || input.left ? -1 : 1;
    const next = at < 0 ? (delta > 0 ? 0 : items.length - 1) : (at + delta + items.length) % items.length;
    this.focus(items[next]);
    return false;
  }

  /** Forgets the highlight (a screen closed or changed page). */
  reset(): void {
    this.current?.classList.remove(CURRENT);
    this.current = null;
  }

  private focus(el: HTMLElement): void {
    this.current?.classList.remove(CURRENT);
    this.current = el;
    el.classList.add(CURRENT);
    el.focus({ preventScroll: false });
    el.scrollIntoView({ block: 'nearest' });
  }

  private activate(el: HTMLElement): void {
    if (el instanceof HTMLInputElement && el.type === 'range') return;
    el.click();
  }

  /** Steps a slider or select; false if the control has no left / right. */
  private adjust(el: HTMLElement, direction: 1 | -1): boolean {
    if (el instanceof HTMLInputElement && el.type === 'range') {
      const step = Number(el.step) || 1;
      const value = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + step * direction));
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el instanceof HTMLSelectElement) {
      const i = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + direction));
      if (i !== el.selectedIndex) {
        el.selectedIndex = i;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    }
    return false;
  }
}
