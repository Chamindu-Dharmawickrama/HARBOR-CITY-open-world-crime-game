import * as THREE from 'three';
import type { MarkerKind } from './mission-def';

export const MARKER_COLOURS: Readonly<
  Record<Exclude<MarkerKind, 'none'> | 'start' | 'destination' | 'pickup', number>
> = {
  start: 0xffb547,
  destination: 0xffd54a,
  target: 0xff5a4f,
  friend: 0x5fd18a,
  vehicle: 0x59a8ff,
  pickup: 0xffd54a,
};

/** Start columns and the destination: radius (m), height (m). */
export const MARKER_SIZES = {
  startRadius: 1.15,
  startHeight: 2.6,
  beamRadius: 0.55,
  beamHeight: 42,
  chevronLift: 0.9,
} as const;

/** Solid colour that reads against a bright sky (additive glow would wash out to white). */
function solid(colour: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: colour,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    fog: false,
  });
}

function glow(colour: number, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: colour,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}

interface Pool {
  readonly items: THREE.Object3D[];
  used: number;
  readonly make: () => THREE.Object3D;
}

/**
 * Mission marks in the world: amber columns where missions start, a ring and a sky beam on the
 * destination, chevrons over actors (red targets, green friends, blue vehicles) and spinning
 * pickups. Meshes are pooled; every frame the owner lists what to show (no allocations).
 */
export class MissionMarkers {
  readonly root = new THREE.Group();
  private readonly destination: THREE.Group;
  private readonly destRing: THREE.Mesh;
  private readonly startGeo = new THREE.CylinderGeometry(
    MARKER_SIZES.startRadius,
    MARKER_SIZES.startRadius,
    MARKER_SIZES.startHeight,
    28,
    1,
    true,
  );
  private readonly ringGeo = new THREE.RingGeometry(0.86, 1, 48);
  private readonly chevronGeo = new THREE.ConeGeometry(0.22, 0.44, 4);
  private readonly pickupGeo = new THREE.OctahedronGeometry(0.32);
  private readonly startMat = glow(MARKER_COLOURS.start, 0.32);
  private readonly startRingMat = glow(MARKER_COLOURS.start, 0.8);
  private readonly destMat = glow(MARKER_COLOURS.destination, 0.16);
  private readonly destRingMat = glow(MARKER_COLOURS.destination, 0.75);
  private readonly chevronMats: Record<Exclude<MarkerKind, 'none'>, THREE.MeshBasicMaterial> = {
    target: solid(MARKER_COLOURS.target),
    friend: solid(MARKER_COLOURS.friend),
    vehicle: solid(MARKER_COLOURS.vehicle),
  };
  private readonly pickupMat = solid(MARKER_COLOURS.pickup);
  private readonly starts: Pool = { items: [], used: 0, make: () => this.makeStart() };
  private readonly chevrons: Record<Exclude<MarkerKind, 'none'>, Pool> = {
    target: { items: [], used: 0, make: () => this.makeChevron(this.chevronMats.target) },
    friend: { items: [], used: 0, make: () => this.makeChevron(this.chevronMats.friend) },
    vehicle: { items: [], used: 0, make: () => this.makeChevron(this.chevronMats.vehicle) },
  };
  private readonly pickups: Pool = {
    items: [],
    used: 0,
    make: () => new THREE.Mesh(this.pickupGeo, this.pickupMat),
  };
  private readonly pools: readonly Pool[] = [
    this.starts,
    this.pickups,
    this.chevrons.target,
    this.chevrons.friend,
    this.chevrons.vehicle,
  ];
  private time = 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'missionMarkers';
    this.destination = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(
        MARKER_SIZES.beamRadius,
        MARKER_SIZES.beamRadius,
        MARKER_SIZES.beamHeight,
        16,
        1,
        true,
      ),
      this.destMat,
    );
    beam.position.y = MARKER_SIZES.beamHeight / 2;
    this.destRing = new THREE.Mesh(this.ringGeo, this.destRingMat);
    this.destRing.rotation.x = -Math.PI / 2;
    this.destRing.position.y = 0.08;
    this.destination.add(beam, this.destRing);
    this.destination.visible = false;
    this.root.add(this.destination);
    scene.add(this.root);
  }

  /** Starts a frame: everything is hidden until listed again. */
  begin(dt: number): void {
    this.time += dt;
    for (const pool of this.pools) {
      for (let i = 0; i < pool.used; i++) pool.items[i].visible = false;
      pool.used = 0;
    }
    this.destination.visible = false;
  }

  start(x: number, y: number, z: number): void {
    const g = this.take(this.starts);
    g.position.set(x, y, z);
    const pulse = 1 + Math.sin(this.time * 3) * 0.04;
    g.scale.set(pulse, 1, pulse);
  }

  destinationAt(x: number, y: number, z: number, radius: number): void {
    this.destination.visible = true;
    this.destination.position.set(x, y, z);
    this.destRing.scale.setScalar(radius);
  }

  /** A chevron floating over something `height` m tall. */
  chevron(kind: Exclude<MarkerKind, 'none'>, x: number, y: number, z: number, height: number): void {
    const m = this.take(this.chevrons[kind]);
    m.position.set(x, y + height + MARKER_SIZES.chevronLift + Math.sin(this.time * 2.6) * 0.12, z);
    m.rotation.y = this.time * 1.4;
  }

  pickup(x: number, y: number, z: number): void {
    const m = this.take(this.pickups);
    m.position.set(x, y + 0.7 + Math.sin(this.time * 2) * 0.1, z);
    m.rotation.y = this.time * 2;
  }

  /** Builds one of everything and compiles the shaders now (the first mission would stall a frame). */
  warm(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    const at = camera.position;
    this.begin(0);
    this.start(at.x, at.y - 30, at.z - 20);
    this.destinationAt(at.x, at.y - 30, at.z - 20, 4);
    for (const kind of ['target', 'friend', 'vehicle'] as const)
      this.chevron(kind, at.x, at.y - 30, at.z - 20, 1);
    this.pickup(at.x, at.y - 30, at.z - 20);
    renderer.compile(this.root, camera);
    this.begin(0);
  }

  private makeStart(): THREE.Object3D {
    const group = new THREE.Group();
    const column = new THREE.Mesh(this.startGeo, this.startMat);
    column.position.y = MARKER_SIZES.startHeight / 2;
    const ring = new THREE.Mesh(this.ringGeo, this.startRingMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    ring.scale.setScalar(MARKER_SIZES.startRadius + 0.25);
    group.add(column, ring);
    return group;
  }

  private makeChevron(mat: THREE.Material): THREE.Object3D {
    const mesh = new THREE.Mesh(this.chevronGeo, mat);
    mesh.rotation.x = Math.PI;
    return mesh;
  }

  private take(pool: Pool): THREE.Object3D {
    let item = pool.items[pool.used];
    if (!item) {
      item = pool.make();
      pool.items.push(item);
      this.root.add(item);
    }
    pool.used++;
    item.visible = true;
    return item;
  }
}
