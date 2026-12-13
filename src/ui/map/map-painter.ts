import type { MapData, MapPolygon } from './map-data';

/** Things shown on the minimap and the full map. */
export const BLIP_KINDS = [
  'safehouse',
  'arms',
  'clothes',
  'freshCoat',
  'hospital',
  'station',
  'mission',
  'objective',
  'waypoint',
  'police',
  'enemy',
  'friend',
  'vehicle',
  'garage',
  'race',
  'mayhem',
  'export',
] as const;
export type BlipKind = (typeof BLIP_KINDS)[number];

export interface BlipStyle {
  readonly colour: string;
  /** One letter in a disc, or a shape for live markers. */
  readonly glyph: string;
  readonly shape: 'disc' | 'dot' | 'diamond' | 'pin';
  readonly label: string;
  /** Shown in the legend of the full map. */
  readonly legend: boolean;
}

export const BLIP_STYLES: Readonly<Record<BlipKind, BlipStyle>> = {
  safehouse: { colour: '#5fd18a', glyph: 'S', shape: 'disc', label: 'Safehouse (save)', legend: true },
  garage: { colour: '#5fd18a', glyph: 'G', shape: 'disc', label: 'Safehouse garage', legend: true },
  arms: { colour: '#e07a3a', glyph: 'A', shape: 'disc', label: 'Ironside Arms', legend: true },
  clothes: { colour: '#d46bb3', glyph: 'T', shape: 'disc', label: 'Threadline', legend: true },
  freshCoat: { colour: '#3fe0b0', glyph: 'F', shape: 'disc', label: 'Fresh Coat', legend: true },
  hospital: { colour: '#f05a5a', glyph: '+', shape: 'disc', label: 'Hospital', legend: true },
  station: { colour: '#4f7cf0', glyph: 'P', shape: 'disc', label: 'HCPD station', legend: true },
  mission: { colour: '#ffb547', glyph: '!', shape: 'disc', label: 'Story mission', legend: true },
  objective: { colour: '#ffd54a', glyph: '', shape: 'diamond', label: 'Objective', legend: true },
  waypoint: { colour: '#c77dff', glyph: '', shape: 'pin', label: 'Your waypoint', legend: true },
  police: { colour: '#4f8cff', glyph: '', shape: 'dot', label: 'Police', legend: true },
  enemy: { colour: '#ff4f4f', glyph: '', shape: 'dot', label: 'Hostile', legend: true },
  friend: { colour: '#5fd18a', glyph: '', shape: 'dot', label: 'Friendly', legend: false },
  vehicle: { colour: '#59a8ff', glyph: '', shape: 'diamond', label: 'Mission vehicle', legend: false },
  race: { colour: '#f2d14c', glyph: 'R', shape: 'disc', label: 'Street race', legend: true },
  mayhem: { colour: '#ff5c8a', glyph: 'M', shape: 'disc', label: 'Mayhem', legend: true },
  export: { colour: '#9ad1ff', glyph: 'E', shape: 'disc', label: 'Export crane', legend: true },
};

/** Map colours (a dark, readable street map). */
export const MAP_COLOURS = {
  water: '#0e1b28',
  land: '#252a27',
  block: '#30363a',
  park: '#23382a',
  building: '#434a52',
  pier: '#3d3832',
  road: '#5d646e',
  major: '#7a818b',
  bridge: '#8a909a',
  tunnel: '#4a5058',
  route: '#c77dff',
  search: 'rgba(79, 140, 255, 0.22)',
  searchEdge: 'rgba(130, 170, 255, 0.85)',
} as const;

function polygon(ctx: CanvasRenderingContext2D, points: MapPolygon, x0: number, z0: number, k: number): void {
  if (points.length < 6) return;
  ctx.moveTo((points[0] - x0) * k, (points[1] - z0) * k);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo((points[i] - x0) * k, (points[i + 1] - z0) * k);
  ctx.closePath();
}

function fill(
  ctx: CanvasRenderingContext2D,
  list: readonly MapPolygon[],
  colour: string,
  x0: number,
  z0: number,
  k: number,
): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  for (const p of list) polygon(ctx, p, x0, z0, k);
  ctx.fill();
}

/**
 * Pre-renders the city into a canvas at `metresPerPixel` (north up: −Z at the top). Drawn once at
 * load; the minimap and the full map draw rotated, scaled pieces of it.
 */
export function rasterizeMap(data: MapData, metresPerPixel: number): HTMLCanvasElement {
  const { minX, minZ, maxX, maxZ } = data.bounds;
  const k = 1 / metresPerPixel;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((maxX - minX) * k);
  canvas.height = Math.ceil((maxZ - minZ) * k);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = MAP_COLOURS.water;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  fill(ctx, data.land, MAP_COLOURS.land, minX, minZ, k);
  fill(ctx, data.piers, MAP_COLOURS.pier, minX, minZ, k);
  fill(ctx, data.blocks, MAP_COLOURS.block, minX, minZ, k);
  fill(ctx, data.parks, MAP_COLOURS.park, minX, minZ, k);
  fill(ctx, data.buildings, MAP_COLOURS.building, minX, minZ, k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Narrow roads first, then the wide ones over them; bridges last (over water).
  const order: Record<string, number> = { alley: 0, street: 1, tunnel: 2, arterial: 3, ring: 3, bridge: 4 };
  const roads = [...data.roads].sort((a, b) => (order[a.cls] ?? 0) - (order[b.cls] ?? 0));
  for (const r of roads) {
    ctx.beginPath();
    ctx.moveTo((r.ax - minX) * k, (r.az - minZ) * k);
    ctx.lineTo((r.bx - minX) * k, (r.bz - minZ) * k);
    const major = r.cls === 'arterial' || r.cls === 'ring';
    ctx.strokeStyle =
      r.cls === 'bridge'
        ? MAP_COLOURS.bridge
        : r.cls === 'tunnel'
          ? MAP_COLOURS.tunnel
          : major
            ? MAP_COLOURS.major
            : MAP_COLOURS.road;
    ctx.setLineDash(r.cls === 'tunnel' ? [6, 4] : []);
    ctx.lineWidth = Math.max(1.2, r.width * k * (r.cls === 'alley' ? 0.8 : 1));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  return canvas;
}

/** Draws a blip centred at (x, y) canvas pixels; `size` is its radius. */
export function paintBlip(
  ctx: CanvasRenderingContext2D,
  kind: BlipKind,
  x: number,
  y: number,
  size: number,
): void {
  const style = BLIP_STYLES[kind];
  ctx.fillStyle = style.colour;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.lineWidth = Math.max(1, size * 0.22);
  switch (style.shape) {
    case 'disc':
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (style.glyph) {
        ctx.fillStyle = '#10151b';
        ctx.font = `bold ${Math.round(size * 1.35)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(style.glyph, x, y + size * 0.06);
      }
      break;
    case 'dot':
      ctx.beginPath();
      ctx.arc(x, y, size * 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    case 'diamond':
      ctx.beginPath();
      ctx.moveTo(x, y - size);
      ctx.lineTo(x + size, y);
      ctx.lineTo(x, y + size);
      ctx.lineTo(x - size, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case 'pin':
      ctx.beginPath();
      ctx.arc(x, y - size * 0.9, size * 0.75, Math.PI * 0.85, Math.PI * 2.15);
      ctx.lineTo(x, y + size * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
  }
}

/** The player's arrow at (x, y) pointing along screen direction (dx, dy) (unit). */
export function paintPlayer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dx: number,
  dy: number,
  size: number,
): void {
  const px = -dy;
  const py = dx;
  ctx.beginPath();
  ctx.moveTo(x + dx * size, y + dy * size);
  ctx.lineTo(x - dx * size * 0.7 + px * size * 0.7, y - dy * size * 0.7 + py * size * 0.7);
  ctx.lineTo(x - dx * size * 0.35, y - dy * size * 0.35);
  ctx.lineTo(x - dx * size * 0.7 - px * size * 0.7, y - dy * size * 0.7 - py * size * 0.7);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.lineWidth = Math.max(1, size * 0.18);
  ctx.fill();
  ctx.stroke();
}
