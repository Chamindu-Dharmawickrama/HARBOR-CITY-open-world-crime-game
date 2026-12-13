/** One weapon on the wheel. */
export interface WheelEntry {
  readonly id: string;
  readonly name: string;
  /** "12 / 48", '' for melee. */
  readonly ammo: string;
  /** Has rounds (or is melee): can be picked. */
  readonly usable: boolean;
}

/** The pointer must be this far out (0..1 of the wheel radius) to pick a weapon. */
const DEADZONE = 0.35;

/**
 * The weapon wheel (held key / LB): every weapon carried around a ring; the mouse or the right
 * stick points at one, releasing the key equips it. Time slows while it is open (the game decides).
 */
/** Ring radius (CSS px) so that `count` items of ~112 px fit around it without overlapping. */
function wheelRadius(count: number): number {
  return Math.max(118, (count * 116) / (Math.PI * 2));
}

export class WeaponWheel {
  readonly element: HTMLDivElement;
  private readonly ring: HTMLDivElement;
  private readonly label: HTMLDivElement;
  private items: HTMLDivElement[] = [];
  private entries: readonly WheelEntry[] = [];
  private open = false;
  /** Virtual pointer (−1..1, +y down) driven by mouse motion. */
  private px = 0;
  private py = 0;
  private highlighted = -1;

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'hc-wheel';
    this.element.dataset['testid'] = 'weapon-wheel';
    this.element.hidden = true;
    this.ring = document.createElement('div');
    this.ring.className = 'hc-wheel-ring';
    this.label = document.createElement('div');
    this.label.className = 'hc-wheel-label';
    this.element.append(this.ring, this.label);
    parent.appendChild(this.element);
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** The weapon under the pointer, or null. */
  get selected(): WheelEntry | null {
    return this.entries[this.highlighted] ?? null;
  }

  show(entries: readonly WheelEntry[], current: string): void {
    this.entries = entries;
    this.open = true;
    this.element.hidden = false;
    this.ring.replaceChildren();
    this.items = entries.map((e, i) => {
      const item = document.createElement('div');
      item.className = 'hc-wheel-item';
      item.dataset['weapon'] = e.id;
      const angle = (i / entries.length) * Math.PI * 2;
      const radius = wheelRadius(entries.length);
      item.style.transform = `translate(${(Math.sin(angle) * radius).toFixed(1)}px, ${(-Math.cos(angle) * radius).toFixed(1)}px)`;
      const name = document.createElement('b');
      name.textContent = e.name;
      const ammo = document.createElement('small');
      ammo.textContent = e.ammo;
      item.append(name, ammo);
      item.classList.toggle('hc-wheel-empty', !e.usable);
      item.classList.toggle('hc-wheel-current', e.id === current);
      this.ring.appendChild(item);
      return item;
    });
    this.px = 0;
    this.py = 0;
    this.setHighlight(entries.findIndex((e) => e.id === current));
  }

  hide(): void {
    this.open = false;
    this.element.hidden = true;
  }

  /**
   * Moves the pointer: mouse motion (dx right, dy down, in wheel radii) and/or an absolute stick
   * direction (sx, sy: −1..1, +y down; used when pushed past the dead zone).
   */
  point(dx: number, dy: number, sx: number, sy: number): void {
    if (!this.open || this.entries.length === 0) return;
    let x: number;
    let y: number;
    if (Math.hypot(sx, sy) > 0.5) {
      x = sx;
      y = sy;
    } else {
      this.px += dx;
      this.py += dy;
      const len = Math.hypot(this.px, this.py);
      if (len > 1) {
        this.px /= len;
        this.py /= len;
      }
      x = this.px;
      y = this.py;
    }
    if (Math.hypot(x, y) < DEADZONE) return;
    // Clockwise from straight up.
    const angle = (Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2);
    const n = this.entries.length;
    this.setHighlight(Math.round((angle / (Math.PI * 2)) * n) % n);
  }

  private setHighlight(index: number): void {
    if (index === this.highlighted && this.items[index]?.classList.contains('hc-wheel-on')) return;
    this.highlighted = index;
    this.items.forEach((item, i) => item.classList.toggle('hc-wheel-on', i === index));
    const e = this.entries[index];
    this.label.textContent = e
      ? `${e.name}${e.ammo ? `  ${e.ammo}` : ''}${e.usable ? '' : ' (no ammo)'}`
      : '';
  }
}
