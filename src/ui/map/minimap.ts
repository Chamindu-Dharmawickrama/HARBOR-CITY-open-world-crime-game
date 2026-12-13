import type { MapData } from './map-data';
import type { MapOverlay } from './map-overlay';
import { MAP_COLOURS, paintBlip, paintPlayer } from './map-painter';

/** CSS size of the minimap (px). */
const SIZE = 196;

/**
 * The radar in the bottom-left corner: a circular window on the pre-rendered map around the
 * player, turning with the camera (or north up), with the GPS route, the police search area and
 * blips (important ones stay on the rim when out of range). Redrawn at most 30 times a second.
 */
export class Minimap {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly north: HTMLSpanElement;
  private timer = 0;
  private visible = true;
  /** Last view (probe). */
  readonly view = { radius: 0, rotation: 0, drawn: 0 };

  constructor(
    parent: HTMLElement,
    private readonly raster: HTMLCanvasElement,
    private readonly bounds: MapData['bounds'],
    private readonly metresPerPixel: number,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'hc-minimap';
    this.element.dataset['testid'] = 'minimap';
    this.canvas = document.createElement('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(SIZE * dpr);
    this.canvas.height = Math.round(SIZE * dpr);
    this.canvas.style.width = `${SIZE}px`;
    this.canvas.style.height = `${SIZE}px`;
    this.ctx = this.canvas.getContext('2d');
    this.north = document.createElement('span');
    this.north.className = 'hc-minimap-north';
    this.north.textContent = 'N';
    this.element.append(this.canvas, this.north);
    parent.appendChild(this.element);
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.element.hidden = !visible;
  }

  /**
   * `radius`: metres from the centre to the rim. `rotation`: the camera yaw when the map turns
   * with the camera (forward is up), 0 for north up.
   */
  draw(overlay: MapOverlay, radius: number, rotation: number, dt: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.visible) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 1 / 30;
    this.view.radius = radius;
    this.view.rotation = rotation;
    this.view.drawn++;
    const size = this.canvas.width;
    const r = size / 2;
    const scale = r / radius;
    const { x: px, z: pz } = overlay.player;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);

    ctx.save();
    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(r, r, r - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = MAP_COLOURS.water;
    ctx.fillRect(0, 0, size, size);
    ctx.translate(r, r);
    ctx.rotate(rotation);
    ctx.scale(scale, scale);
    ctx.translate(-px, -pz);
    const mpp = this.metresPerPixel;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this.raster,
      this.bounds.minX,
      this.bounds.minZ,
      this.raster.width * mpp,
      this.raster.height * mpp,
    );
    const s = overlay.search;
    if (s.active) {
      ctx.beginPath();
      ctx.arc(s.x, s.z, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = MAP_COLOURS.search;
      ctx.fill();
      ctx.lineWidth = 2 / scale;
      ctx.strokeStyle = MAP_COLOURS.searchEdge;
      ctx.stroke();
    }
    if (overlay.routeCount > 1) {
      const route = overlay.route;
      ctx.beginPath();
      ctx.moveTo(route[0], route[1]);
      for (let i = 1; i < overlay.routeCount; i++) ctx.lineTo(route[i * 2], route[i * 2 + 1]);
      ctx.lineWidth = 5 / scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = MAP_COLOURS.route;
      ctx.stroke();
    }
    ctx.restore();

    // Blips in screen space (constant size); edge blips are pinned to the rim.
    const blipSize = size * 0.04;
    const rim = r - blipSize - 2;
    for (let i = 0; i < overlay.count; i++) {
      const b = overlay.blips[i];
      const dx = (b.x - px) * scale;
      const dz = (b.z - pz) * scale;
      let sx = dx * cos - dz * sin;
      let sy = dx * sin + dz * cos;
      const d = Math.hypot(sx, sy);
      if (d > rim) {
        if (!b.edge) continue;
        sx *= rim / d;
        sy *= rim / d;
      }
      paintBlip(ctx, b.kind, r + sx, r + sy, blipSize);
    }
    if (overlay.waypoint) {
      const dx = (overlay.waypoint.x - px) * scale;
      const dz = (overlay.waypoint.z - pz) * scale;
      let sx = dx * cos - dz * sin;
      let sy = dx * sin + dz * cos;
      const d = Math.hypot(sx, sy);
      if (d > rim) {
        sx *= rim / d;
        sy *= rim / d;
      }
      paintBlip(ctx, 'waypoint', r + sx, r + sy, blipSize);
    }
    // The player: heading (sin, cos) in world x/z, turned like the map.
    const hx = Math.sin(overlay.player.heading);
    const hz = Math.cos(overlay.player.heading);
    paintPlayer(ctx, r, r, hx * cos - hz * sin, hx * sin + hz * cos, size * 0.05);
    // North on the rim.
    const nx = sin;
    const ny = -cos;
    const css = SIZE / 2;
    this.north.style.transform = `translate(${(nx * (css - 9)).toFixed(1)}px, ${(ny * (css - 9)).toFixed(1)}px)`;
  }
}
