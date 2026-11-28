/** What the combat HUD needs each frame (a read-only view of the player's weapon state). */
export interface CombatHudState {
  weaponName: string;
  /** Rounds in the magazine / reserve; null for melee. */
  mag: number | null;
  reserve: number | null;
  /** 0..1 while reloading, else 0. */
  reloading: number;
  crosshair: boolean;
  /** Crosshair gap in pixels (from the spread cone). */
  gap: number;
  melee: boolean;
  scoped: boolean;
  sinceHit: number;
  sinceKill: number;
  headshot: boolean;
  /** Locked target on screen (pixels) or null. */
  lockX: number | null;
  lockY: number;
}

function el(className: string, parent: HTMLElement, tag = 'div'): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  parent.appendChild(e);
  return e;
}

/**
 * Weapon panel (name, magazine / reserve, reload progress), a crosshair whose gap follows the
 * spread, hit and kill markers, the sniper scope overlay and the gamepad lock-on reticle. The DOM
 * is touched only when something shown changes.
 */
export class CombatHud {
  private readonly panel: HTMLElement;
  private readonly name: HTMLElement;
  private readonly ammo: HTMLElement;
  private readonly reload: HTMLElement;
  private readonly reloadFill: HTMLElement;
  private readonly cross: HTMLElement;
  private readonly ticks: HTMLElement[];
  private readonly marker: HTMLElement;
  private readonly scope: HTMLElement;
  private readonly lock: HTMLElement;
  private shownName = '';
  private shownAmmo = '';
  private shownGap = -1;
  private shownCross = false;
  private shownReload = -1;
  private shownMarker = -1;
  private shownScope = false;
  private shownLock = false;
  private panelTimer = 0;

  constructor(root: HTMLElement) {
    this.panel = el('hc-weapon', root);
    this.panel.dataset['testid'] = 'hud-weapon';
    this.name = el('hc-weapon-name', this.panel);
    this.ammo = el('hc-weapon-ammo', this.panel);
    this.reload = el('hc-weapon-reload', this.panel);
    this.reloadFill = el('hc-weapon-reload-fill', this.reload);
    this.cross = el('hc-crosshair', root);
    this.cross.dataset['testid'] = 'crosshair';
    this.ticks = ['t', 'r', 'b', 'l'].map((side) => el(`hc-crosshair-tick hc-tick-${side}`, this.cross));
    el('hc-crosshair-dot', this.cross);
    this.marker = el('hc-hitmarker', root);
    this.scope = el('hc-scope', root);
    this.lock = el('hc-lock', root);
    this.cross.hidden = true;
    this.scope.hidden = true;
    this.lock.hidden = true;
    this.marker.style.opacity = '0';
  }

  setVisible(visible: boolean): void {
    this.panel.hidden = !visible;
    if (!visible) {
      this.cross.hidden = true;
      this.lock.hidden = true;
      this.scope.hidden = true;
      this.shownCross = false;
      this.shownLock = false;
      this.shownScope = false;
    }
  }

  update(s: CombatHudState, dt: number): void {
    if (s.weaponName !== this.shownName) {
      this.shownName = s.weaponName;
      this.name.textContent = s.weaponName;
      this.panelTimer = 3;
    }
    const ammo = s.mag === null ? '' : `${s.mag} / ${s.reserve ?? 0}`;
    if (ammo !== this.shownAmmo) {
      this.shownAmmo = ammo;
      this.ammo.textContent = ammo;
      if (ammo !== '') this.panelTimer = Math.max(this.panelTimer, 1.5);
    }
    // The panel fades out a while after the last change unless a gun is out.
    this.panelTimer -= dt;
    this.panel.classList.toggle('hc-weapon-idle', this.panelTimer <= 0 && s.mag === null);
    const reload = Math.round(s.reloading * 50) / 50;
    if (reload !== this.shownReload) {
      this.shownReload = reload;
      this.reload.hidden = reload <= 0;
      this.reloadFill.style.width = `${reload * 100}%`;
    }
    const cross = s.crosshair && !s.scoped;
    if (cross !== this.shownCross) {
      this.shownCross = cross;
      this.cross.hidden = !cross;
    }
    const gap = Math.round(Math.min(80, Math.max(3, s.gap)));
    if (cross && gap !== this.shownGap) {
      this.shownGap = gap;
      const [t, r, b, l] = this.ticks;
      t.style.transform = `translate(-50%, ${-gap - 9}px)`;
      b.style.transform = `translate(-50%, ${gap}px)`;
      l.style.transform = `translate(${-gap - 9}px, -50%)`;
      r.style.transform = `translate(${gap}px, -50%)`;
    }
    if (s.scoped !== this.shownScope) {
      this.shownScope = s.scoped;
      this.scope.hidden = !s.scoped;
    }
    // Hit marker: white X, red for a kill, fades over 0.3 s.
    const age = Math.min(s.sinceHit, s.sinceKill);
    const alpha = age < 0.3 ? Math.round((1 - age / 0.3) * 20) / 20 : 0;
    if (alpha !== this.shownMarker) {
      this.shownMarker = alpha;
      this.marker.style.opacity = String(alpha);
      this.marker.classList.toggle('hc-hitmarker-kill', s.sinceKill < 0.3);
      this.marker.classList.toggle('hc-hitmarker-head', s.headshot);
    }
    const lock = s.lockX !== null;
    if (lock !== this.shownLock) {
      this.shownLock = lock;
      this.lock.hidden = !lock;
    }
    if (lock)
      this.lock.style.transform = `translate(${Math.round(s.lockX ?? 0)}px, ${Math.round(s.lockY)}px) rotate(45deg)`;
  }
}
