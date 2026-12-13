import type { MapData } from './map-data';
import type { MapOverlay } from './map-overlay';
import { BLIP_KINDS, BLIP_STYLES, MAP_COLOURS, paintBlip, paintPlayer } from './map-painter';

/** Pan / zoom / select input from the game's actions (keyboard, gamepad) for one frame. */
export interface MapInput {
  /** −1..1 (right / down positive). */
  panX: number;
  panY: number;
  /** > 0 zooms in, < 0 out (per second). */
  zoom: number;
  /** Set (or clear) the waypoint at the centre cross. */
  select: boolean;
}

export interface MapScreenActions {
  /** A waypoint at (x, z) or none (null). */
  setWaypoint(point: { x: number; z: number } | null): void;
  close(): void;
}

const MAX_SCALE = 4;
/** Clicking within this many CSS px of the waypoint removes it. */
const PICK = 14;

/**
 * The full-screen map: pan (drag, WASD, left stick), zoom (wheel, triggers, Q/E) around the cursor
 * or the centre, click (or A / Space at the cross) to set or clear a waypoint, and a legend.
 * The game is paused while it is open.
 */
export class MapScreen {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly coords: HTMLDivElement;
  private open = false;
  /** View centre (world) and scale (CSS px per metre). */
  readonly view = { x: 0, z: 0, scale: 0.5 };
  private minScale = 0.2;
  private drag: { x: number; y: number; moved: number } | null = null;
  private dirty = true;
  private redrawTimer = 0;

  constructor(
    parent: HTMLElement,
    private readonly raster: HTMLCanvasElement,
    private readonly data: MapData,
    private readonly metresPerPixel: number,
    private readonly actions: MapScreenActions,
    private readonly overlay: MapOverlay,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'hc-map';
    this.element.dataset['testid'] = 'map-screen';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', 'Map');
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hc-map-canvas';
    this.ctx = this.canvas.getContext('2d');
    const cross = document.createElement('div');
    cross.className = 'hc-map-cross';
    const title = document.createElement('div');
    title.className = 'hc-map-title';
    title.textContent = 'HARBOR CITY';
    this.coords = document.createElement('div');
    this.coords.className = 'hc-map-help';
    this.coords.textContent =
      'Drag or WASD / left stick to pan · wheel, Q/E or D-pad to zoom · click or Space / A for a waypoint · M, Esc or B to close';
    this.element.append(this.canvas, cross, title, this.legend(), this.coords);
    parent.appendChild(this.element);

    this.canvas.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, moved: 0 };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.drag.moved += Math.abs(dx) + Math.abs(dy);
      this.view.x -= dx / this.view.scale;
      this.view.z -= dy / this.view.scale;
      this.clampView();
      this.dirty = true;
    });
    this.canvas.addEventListener('pointerup', (e) => {
      const drag = this.drag;
      this.drag = null;
      if (!drag || drag.moved > 6 || e.button !== 0) return;
      const rect = this.canvas.getBoundingClientRect();
      this.pick(e.clientX - rect.left, e.clientY - rect.top);
    });
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.actions.setWaypoint(null);
      this.dirty = true;
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
      },
      { passive: false },
    );
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean, centreX = this.view.x, centreZ = this.view.z): void {
    if (open === this.open) return;
    this.open = open;
    this.element.hidden = !open;
    this.drag = null;
    if (!open) return;
    this.resize();
    this.view.x = centreX;
    this.view.z = centreZ;
    this.view.scale = Math.max(this.minScale, Math.min(MAX_SCALE, 0.9));
    this.clampView();
    this.dirty = true;
  }

  /** World point under a CSS pixel of the map. */
  toWorld(cssX: number, cssY: number): { x: number; z: number } {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return {
      x: this.view.x + (cssX - w / 2) / this.view.scale,
      z: this.view.z + (cssY - h / 2) / this.view.scale,
    };
  }

  /** Keyboard / gamepad input and redraw (call every frame while open). */
  update(dt: number, input: MapInput): void {
    if (!this.open) return;
    if (input.panX !== 0 || input.panY !== 0) {
      const speed = 520 / this.view.scale;
      this.view.x += input.panX * speed * dt;
      this.view.z += input.panY * speed * dt;
      this.clampView();
      this.dirty = true;
    }
    if (input.zoom !== 0) {
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      this.zoomAt(w / 2, h / 2, Math.exp(input.zoom * 2.2 * dt));
    }
    if (input.select) {
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      this.pick(w / 2, h / 2);
    }
    if (this.canvas.width !== Math.round(this.canvas.clientWidth * this.dpr())) this.resize();
    // Live blips move: redraw a few times a second even when the view is still.
    this.draw(dt);
  }

  /** Marks the map for a redraw (the waypoint changed elsewhere). */
  invalidate(): void {
    this.dirty = true;
  }

  private dpr(): number {
    return Math.min(2, window.devicePixelRatio || 1);
  }

  private resize(): void {
    const dpr = this.dpr();
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const { minX, minZ, maxX, maxZ } = this.data.bounds;
    this.minScale = Math.min(w / (maxX - minX), h / (maxZ - minZ)) * 0.95;
    this.dirty = true;
  }

  private clampView(): void {
    const { minX, minZ, maxX, maxZ } = this.data.bounds;
    this.view.x = Math.min(maxX, Math.max(minX, this.view.x));
    this.view.z = Math.min(maxZ, Math.max(minZ, this.view.z));
  }

  private zoomAt(cssX: number, cssY: number, factor: number): void {
    const before = this.toWorld(cssX, cssY);
    this.view.scale = Math.min(MAX_SCALE, Math.max(this.minScale, this.view.scale * factor));
    const after = this.toWorld(cssX, cssY);
    this.view.x += before.x - after.x;
    this.view.z += before.z - after.z;
    this.clampView();
    this.dirty = true;
  }

  /** Click / select at a CSS pixel: clear the waypoint if it is there, else set one. */
  private pick(cssX: number, cssY: number): void {
    const wp = this.overlay.waypoint;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (wp) {
      const sx = (wp.x - this.view.x) * this.view.scale + w / 2;
      const sy = (wp.z - this.view.z) * this.view.scale + h / 2;
      if (Math.hypot(sx - cssX, sy - cssY) < PICK) {
        this.actions.setWaypoint(null);
        this.dirty = true;
        return;
      }
    }
    this.actions.setWaypoint(this.toWorld(cssX, cssY));
    this.dirty = true;
  }

  private draw(dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.redrawTimer -= dt;
    if (!this.dirty && this.redrawTimer > 0) return;
    this.dirty = false;
    this.redrawTimer = 0.25;
    const dpr = this.dpr();
    const W = this.canvas.width;
    const H = this.canvas.height;
    const k = this.view.scale * dpr;
    const o = this.overlay;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = MAP_COLOURS.water;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(k, k);
    ctx.translate(-this.view.x, -this.view.z);
    ctx.imageSmoothingEnabled = this.view.scale < 1.5;
    const mpp = this.metresPerPixel;
    const b = this.data.bounds;
    ctx.drawImage(this.raster, b.minX, b.minZ, this.raster.width * mpp, this.raster.height * mpp);
    if (o.search.active) {
      ctx.beginPath();
      ctx.arc(o.search.x, o.search.z, o.search.radius, 0, Math.PI * 2);
      ctx.fillStyle = MAP_COLOURS.search;
      ctx.fill();
      ctx.lineWidth = 2 / k;
      ctx.strokeStyle = MAP_COLOURS.searchEdge;
      ctx.stroke();
    }
    if (o.routeCount > 1) {
      ctx.beginPath();
      ctx.moveTo(o.route[0], o.route[1]);
      for (let i = 1; i < o.routeCount; i++) ctx.lineTo(o.route[i * 2], o.route[i * 2 + 1]);
      ctx.lineWidth = 4 / k;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = MAP_COLOURS.route;
      ctx.stroke();
    }
    ctx.restore();
    const toScreen = (x: number, z: number): [number, number] => [
      (x - this.view.x) * k + W / 2,
      (z - this.view.z) * k + H / 2,
    ];
    // District labels.
    ctx.font = `600 ${Math.round(15 * dpr)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of this.data.labels) {
      const [sx, sy] = toScreen(label.x, label.z);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fillText(label.text.toUpperCase(), sx + dpr, sy + dpr);
      ctx.fillStyle = 'rgba(230, 236, 245, 0.75)';
      ctx.fillText(label.text.toUpperCase(), sx, sy);
    }
    const size = 7 * dpr;
    for (let i = 0; i < o.count; i++) {
      const blip = o.blips[i];
      const [sx, sy] = toScreen(blip.x, blip.z);
      if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
      paintBlip(ctx, blip.kind, sx, sy, size);
    }
    if (o.waypoint) {
      const [sx, sy] = toScreen(o.waypoint.x, o.waypoint.z);
      paintBlip(ctx, 'waypoint', sx, sy, size * 1.3);
    }
    const [px, py] = toScreen(o.player.x, o.player.z);
    paintPlayer(ctx, px, py, Math.sin(o.player.heading), Math.cos(o.player.heading), 10 * dpr);
  }

  private legend(): HTMLElement {
    const list = document.createElement('ul');
    list.className = 'hc-map-legend';
    for (const kind of BLIP_KINDS) {
      const style = BLIP_STYLES[kind];
      if (!style.legend) continue;
      const item = document.createElement('li');
      const icon = document.createElement('canvas');
      icon.width = 22;
      icon.height = 22;
      const ctx = icon.getContext('2d');
      if (ctx) paintBlip(ctx, kind, 11, 12, 7);
      item.append(icon, document.createTextNode(style.label));
      list.appendChild(item);
    }
    const you = document.createElement('li');
    const icon = document.createElement('canvas');
    icon.width = 22;
    icon.height = 22;
    const ctx = icon.getContext('2d');
    if (ctx) paintPlayer(ctx, 11, 11, 0, -1, 8);
    you.append(icon, document.createTextNode('You'));
    list.prepend(you);
    return list;
  }
}
