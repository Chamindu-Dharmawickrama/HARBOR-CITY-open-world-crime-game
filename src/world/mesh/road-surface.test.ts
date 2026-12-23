import { beforeAll, describe, expect, it } from 'vitest';
import { CITY } from '../../content/city';
import { generateCity, type CityModel } from '../gen/city-layout';
import { pointSegmentDistance } from '../gen/geometry2d';
import { TRENCH_WALL_OFFSET } from '../gen/road-network';
import type { RoadClass } from '../gen/types';
import { buildLandmarks } from './landmark-mesh';
import type { MeshData } from './mesh-builder';
import { WALKWAY } from './surface-index';
import { WorldMeshFactory } from './world-mesh-factory';

/**
 * What a wheel meets on its way: the ground of the whole city as it is drawn and collided with, followed along
 * both wheel tracks of every lane and of every turn at every junction.
 */
const CELL = 4;
/** Half the distance between the wheels of a car (m). */
const TRACK = 0.8;
/** Things this far above the lane are bridges, not obstacles (m). */
const HEADROOM = 2.6;

class Ground {
  private readonly cells = new Map<number, number[]>();
  private readonly tri: number[] = [];

  private key(gx: number, gz: number): number {
    return (gx + 4096) * 8192 + gz + 4096;
  }

  add({ positions: p, indices }: MeshData): void {
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const area = (p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2]);
      if (Math.abs(area) < 1e-4) continue; // walls
      const t = this.tri.length;
      for (const v of [a, b, c]) this.tri.push(p[v], p[v + 1], p[v + 2]);
      const cell = (axis: number, pick: (...v: number[]) => number): number =>
        Math.floor(pick(p[a + axis], p[b + axis], p[c + axis]) / CELL);
      for (let gx = cell(0, Math.min); gx <= cell(0, Math.max); gx++)
        for (let gz = cell(2, Math.min); gz <= cell(2, Math.max); gz++) {
          const list = this.cells.get(this.key(gx, gz));
          if (list) list.push(t);
          else this.cells.set(this.key(gx, gz), [t]);
        }
    }
  }

  /** The highest ground at (x, z) that is not above `max`; −Infinity where there is none. */
  height(x: number, z: number, max: number): number {
    const T = this.tri;
    let best = -Infinity;
    for (const t of this.cells.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      const [x1, z1, x2, z2] = [T[t + 3] - T[t], T[t + 5] - T[t + 2], T[t + 6] - T[t], T[t + 8] - T[t + 2]];
      const det = x1 * z2 - x2 * z1;
      const u = ((x - T[t]) * z2 - x2 * (z - T[t + 2])) / det;
      const v = (x1 * (z - T[t + 2]) - (x - T[t]) * z1) / det;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const y = T[t + 1] + u * (T[t + 4] - T[t + 1]) + v * (T[t + 7] - T[t + 1]);
      if (y <= max && y > best) best = y;
    }
    return best;
  }
}

interface Step {
  rise: number;
  at: string;
}

let model: CityModel;
let factory: WorldMeshFactory;
let ground: Ground;
let meshes: MeshData[];
const steps: Record<'road' | 'turn', Step[]> = { road: [], turn: [] };

function follow(lane: CityModel['layout']['lanes'][number], side: number): void {
  const points = lane.points.map((i) => model.layout.laneNodes[i]);
  let last = NaN;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 1e-6) continue;
    const [dx, dz] = [(b.x - a.x) / length, (b.z - a.z) / length];
    const parts = Math.max(1, Math.round(length / 0.25));
    for (let s = 0; s <= parts; s++) {
      const d = (length * s) / parts;
      const x = a.x + dx * d - dz * side;
      const z = a.z + dz * d + dx * side;
      const max = a.y + ((b.y - a.y) * s) / parts + HEADROOM;
      // Two readings 3 cm apart: the joint between two meshes is no gap.
      const y = Math.max(ground.height(x, z, max), ground.height(x + dx * 0.03, z + dz * 0.03, max));
      if (Math.abs(y - last) > 0.1)
        steps[lane.isConnector ? 'turn' : 'road'].push({
          rise: Math.abs(y - last),
          at: `${x.toFixed(0)}, ${z.toFixed(0)}`,
        });
      last = y;
    }
  }
}

const above = (list: readonly Step[], rise: number): string[] =>
  list.filter((s) => s.rise > rise).map((s) => `${s.rise.toFixed(2)} m at ${s.at}`);

beforeAll(() => {
  model = generateCity(CITY, 74613);
  factory = new WorldMeshFactory(model, CITY);
  ground = new Ground();
  meshes = factory.index.keys().map((key) => factory.build(key, 'groundDetail', false).mesh);
  meshes.push(buildLandmarks(model.layout, factory.index, model.terrain, CITY).solid);
  for (const mesh of meshes) ground.add(mesh);
  for (const lane of model.layout.lanes) for (const side of [-TRACK, TRACK]) follow(lane, side);
}, 60_000);

describe('REG-W07 the surface of the roads', () => {
  // Before: 217 steps above 0.4 m on the roads and hundreds in the turns, up to 2.5 m: junctions lay level on hillsides.
  it('has no step that stops a car, on any road of the city', () => {
    expect(above(steps.road, 0.4)).toEqual([]);
    expect(above(steps.road, 0.15).length).toBeLessThan(20);
  });

  it('has none in the turns either, but for a few corners that are cut across the kerb', () => {
    expect(above(steps.turn, 0.8)).toEqual([]);
    expect(above(steps.turn, 0.4).length).toBeLessThanOrEqual(5);
    expect(above(steps.turn, 0.25).length).toBeLessThan(25);
  });

  // Before: 86 readings without ground (some 45 m²) at the mouths of the tunnel.
  it('leaves no hole in the ground around a junction', () => {
    const { terrain, layout } = model;
    const holes: string[] = [];
    for (const { node } of layout.junctions) {
      const c = layout.nodes[node];
      for (let x = c.x - 26; x < c.x + 26; x += 0.75)
        for (let z = c.z - 26; z < c.z + 26; z += 0.75)
          if (terrain.isLand(x, z) && ground.height(x, z, 1e3) < -20)
            holes.push(`${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
    expect(holes).toEqual([]);
  });

  // Before: 2.5 % of the area, and seven roads were hidden for the most part, most of them under the gravel of a yard.
  it('is not buried under the ground beside it', () => {
    let readings = 0;
    let covered = 0;
    const buried: string[] = [];
    model.layout.chains.forEach((chain, i) => {
      if (chain.cls === 'bridge' || chain.cls === 'tunnel') return;
      const line = factory.index.centerlines[i];
      let own = 0;
      let under = 0;
      for (let s = 1; s < line.length; s++) {
        const [a, b] = [line[s - 1], line[s]];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        const [dx, dz] = [(b.x - a.x) / length, (b.z - a.z) / length];
        for (let d = 1; d < length - 1; d += 2)
          for (let side = -chain.width / 2 + 0.3; side <= chain.width / 2 - 0.3; side += 0.5) {
            const y = a.y + ((b.y - a.y) * d) / length;
            own++;
            if (ground.height(a.x + dx * d - dz * side, a.z + dz * d + dx * side, y + HEADROOM) > y + 0.03)
              under++;
          }
      }
      readings += own;
      covered += under;
      if (own > 50 && under > own * 0.4)
        buried.push(`${chain.cls} at ${line[0].x.toFixed(0)}, ${line[0].z.toFixed(0)}`);
    });
    expect(buried).toEqual([]);
    expect(covered / readings).toBeLessThan(0.008);
  });
});

/** Upright faces along the roads of `kinds`, `beside` metres from the carriageway: how many show themselves to it. */
function facing(kinds: readonly RoadClass[], beside: number): { toward: number; away: number } {
  const lines = model.layout.chains.flatMap((chain, i) =>
    kinds.includes(chain.cls) ? [{ line: factory.index.centerlines[i], half: chain.width / 2 }] : [],
  );
  const count = { toward: 0, away: 0 };
  for (const { positions: p, indices } of meshes)
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
      const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const flat = Math.hypot(nx, nz);
      if (flat < 1e-6 || Math.abs(ny) > flat * 0.2) continue;
      const at = { x: (p[a] + p[b] + p[c]) / 3, z: (p[a + 2] + p[b + 2] + p[c + 2]) / 3 };
      for (const { line, half } of lines)
        for (let s = 1; s < line.length; s++) {
          const [q, r] = [line[s - 1], line[s]];
          if (Math.abs(at.x - q.x) > 400 || Math.abs(at.z - q.z) > 400) continue;
          const { distance, t } = pointSegmentDistance(at, q, r);
          if (t < 0.02 || t > 0.98 || Math.abs(distance - half - beside) > 0.04) continue;
          const toRoad = (q.x + (r.x - q.x) * t - at.x) * nx + (q.z + (r.z - q.z) * t - at.z) * nz;
          if (Math.abs(toRoad) < distance * flat * 0.9) continue; // the end of something, not its side
          count[toRoad > 0 ? 'toward' : 'away']++;
        }
    }
  return count;
}

describe('REG-W08 the walls beside the roads', () => {
  // Before: the walls of the tunnel, the kerbs and parapets of the bridges and the waterfront kerbs faced away, so
  // nobody on the road saw them (one looked through the tunnel ramp into the harbour).
  it('show themselves to whoever is on the road', () => {
    const tunnel = facing(['tunnel'], TRENCH_WALL_OFFSET);
    // The outer side of the tube on the harbour bed stands in the same place and faces the water.
    expect(tunnel.toward).toBeGreaterThan(300);
    expect(tunnel.away).toBeLessThan(tunnel.toward / 2);
    expect(facing(['bridge'], 0)).toEqual({ toward: expect.any(Number) as number, away: 0 });
    expect(facing(['ring'], 0).away).toBe(0);
    expect(facing(['ring'], 0).toward).toBeGreaterThan(300);
  });

  it('leave no gap in the side of a bridge deck', () => {
    const side = facing(['bridge'], WALKWAY);
    expect(side.away).toBeGreaterThan(300);
    expect(side.toward).toBe(0);
  });
});
