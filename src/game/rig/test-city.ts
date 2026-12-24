import type { Collider } from '@dimforge/rapier3d-compat';
import { LaneNetwork } from '../../ai/traffic/lane-network';
import { CITY } from '../../content/city';
import type { JobCity } from '../../missions/activities/job-city';
import { GROUPS_STATIC_WORLD } from '../../physics/collision-groups';
import type { PhysicsWorld } from '../../physics/physics-world';
import { LaneRouter } from '../../police/lane-router';
import { generateCity, type CityModel } from '../../world/gen/city-layout';
import { generateParkingSpots } from '../../world/gen/parking';
import type { ChunkKey } from '../../world/mesh/chunk-index';
import type { LandmarkMeshes } from '../../world/mesh/landmark-mesh';
import { WorldMeshFactory, type ColliderData } from '../../world/mesh/world-mesh-factory';
import type { PropManager } from '../../world/props/prop-manager';
import { chunkDistance } from '../../world/streaming/chunk-planner';
import { createChunkColliders } from '../../world/streaming/chunk-streamer';

/** The seed of a new game. */
export const CITY_SEED = 74613;

/** The generated city with what most tests need of it. Building it takes about a second. */
export class TestCity {
  readonly model: CityModel;
  readonly net: LaneNetwork;
  /** What the generators of taxi fares, deliveries and calls read. */
  readonly jobs: JobCity;
  readonly factory: WorldMeshFactory;
  private readonly solid = new Map<ChunkKey, ColliderData | null>();
  private landmarkMeshes: LandmarkMeshes | null = null;

  constructor(readonly seed: number) {
    this.model = generateCity(CITY, seed);
    const { layout, terrain } = this.model;
    this.net = new LaneNetwork(layout);
    this.factory = new WorldMeshFactory(this.model, CITY);
    const names = new Map(CITY.districts.map((d) => [d.id, d.name]));
    this.jobs = {
      layout,
      net: this.net,
      terrain,
      parking: generateParkingSpots(layout, terrain),
      router: new LaneRouter(this.net),
      districtName: (id) => names.get(id) ?? id,
    };
  }

  /** What is solid in a chunk (kept: several tests stand in the same streets). */
  collidersOf(key: ChunkKey): ColliderData | null {
    let data = this.solid.get(key);
    if (data === undefined) {
      data = this.factory.build(key, 'groundDetail', true).colliders;
      this.solid.set(key, data);
    }
    return data;
  }

  /** Bridges and tunnel. */
  landmarks(): LandmarkMeshes {
    return (this.landmarkMeshes ??= this.factory.landmarks());
  }
}

const cities = new Map<number, TestCity>();

/** The city of a seed; the same object for every test of a file. */
export function testCity(seed = CITY_SEED): TestCity {
  let city = cities.get(seed);
  if (!city) cities.set(seed, (city = new TestCity(seed)));
  return city;
}

/** Makes parts of the city solid in one physics world, as the streamer does around the player. */
export class CityGround {
  private readonly done = new Map<ChunkKey, Collider[]>();

  constructor(
    private readonly city: TestCity,
    private readonly physics: PhysicsWorld,
    private readonly props: PropManager,
  ) {
    const { solid } = city.landmarks();
    physics.world.createCollider(
      physics.rapier.ColliderDesc.trimesh(
        solid.positions,
        Uint32Array.from(solid.indices),
      ).setCollisionGroups(GROUPS_STATIC_WORLD),
    );
  }

  /** Everything within `radius` of a point becomes solid and stays so. */
  around(x: number, z: number, radius: number): void {
    const { index } = this.city.factory;
    for (const chunk of index.chunks.values()) {
      if (this.done.has(chunk.key) || chunkDistance(chunk.cx, chunk.cz, index.chunkSize, x, z) > radius)
        continue;
      const data = this.city.collidersOf(chunk.key);
      this.done.set(chunk.key, data ? createChunkColliders(this.physics, data) : []);
      this.props.addColliders(chunk.props);
    }
  }

  /** What is farther than `radius` from a point is solid no longer. */
  leave(x: number, z: number, radius: number): void {
    const { index } = this.city.factory;
    for (const chunk of index.chunks.values()) {
      const colliders = this.done.get(chunk.key);
      if (!colliders || chunkDistance(chunk.cx, chunk.cz, index.chunkSize, x, z) <= radius) continue;
      this.done.delete(chunk.key);
      for (const collider of colliders) this.physics.removeCollider(collider);
      this.props.removeColliders(chunk.props);
    }
  }
}
