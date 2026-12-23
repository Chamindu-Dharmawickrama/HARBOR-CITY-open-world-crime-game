import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SceneryModel } from './mission-def';

/** Paint (0xRRGGBB). */
const COLOURS = {
  hull: 0x1f4e5f,
  boot: 0x7a2f28,
  house: 0xe9e4d6,
  window: 0x1b242c,
  stripe: 0xe0a83a,
  deck: 0x6d6a63,
  cart: 0x2f5d57,
  panel: 0x23302f,
  wood: 0x8a5a34,
  steel: 0xb4b9bd,
  jar: 0x5a3420,
  awning: 0xb5432f,
} as const;

/** A box coloured per vertex, its base at `y`. */
function box(
  w: number,
  h: number,
  l: number,
  x: number,
  y: number,
  z: number,
  colour: number,
): THREE.BufferGeometry {
  return paint(new THREE.BoxGeometry(w, h, l).translate(x, y + h / 2, z), colour);
}

function paint(g: THREE.BufferGeometry, colour: number): THREE.BufferGeometry {
  const c = new THREE.Color(colour);
  const n = g.attributes['position'].count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(data, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}

/** The hull: a plan outline pointed at the bow, flared from the waterline to the car deck. */
function hull(width: number, length: number, y0: number, y1: number, flare: number, colour: number) {
  const half = width / 2;
  const back = -length / 2;
  const front = length / 2;
  const shape = new THREE.Shape([
    new THREE.Vector2(-half, back),
    new THREE.Vector2(half, back),
    new THREE.Vector2(half, front - width * 0.9),
    new THREE.Vector2(half * 0.45, front - width * 0.2),
    new THREE.Vector2(0, front),
    new THREE.Vector2(-half * 0.45, front - width * 0.2),
    new THREE.Vector2(-half, front - width * 0.9),
  ]);
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
  // Extruded along +Z in plan coordinates: stand it up (plan y → z, depth → y).
  g.rotateX(Math.PI / 2).scale(1, -1, 1);
  const p = g.attributes['position'];
  for (let i = 0; i < p.count; i++) {
    const k = 1 - flare * (1 - p.getY(i) / (y1 - y0));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) + y0, p.getZ(i) * k);
  }
  // Mirroring flipped the winding.
  for (let i = 0; i < p.count; i += 3) swapVertex(g, i + 1, i + 2);
  g.computeVertexNormals();
  return paint(g, colour);
}

function swapVertex(g: THREE.BufferGeometry, a: number, b: number): void {
  for (const attribute of Object.values(g.attributes))
    for (let k = 0; k < attribute.itemSize; k++) {
      const t = attribute.getComponent(a, k);
      attribute.setComponent(a, k, attribute.getComponent(b, k));
      attribute.setComponent(b, k, t);
    }
}

/** ≈ 60 m long, bow toward +Z, waterline at y = 0. */
function ferryGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    hull(14, 60, -1.2, 0.6, 0.06, COLOURS.boot),
    hull(14.2, 60.4, 0.6, 4.2, 0.03, COLOURS.hull),
    hull(14.6, 61, 4.2, 4.5, 0, COLOURS.stripe),
    // Car deck house, passenger deck, bridge.
    box(12.4, 3.4, 40, 0, 4.5, -5, COLOURS.house),
    box(12.9, 0.25, 43, 0, 7.9, -4.5, COLOURS.deck),
    box(11, 3, 32, 0, 8.15, -6, COLOURS.house),
    box(11.6, 0.25, 34, 0, 11.15, -6, COLOURS.deck),
    box(8, 2.8, 6, 0, 11.4, 6, COLOURS.house),
    box(8.3, 1.1, 5.4, 0, 12.5, 6.6, COLOURS.window),
    box(11.6, 0.3, 3, 0, 14.2, 6.6, COLOURS.deck),
    // Funnel with its band, and the masts.
    box(3, 5, 4.4, 0, 11.4, -12, COLOURS.hull),
    box(3.1, 1, 4.5, 0, 14.2, -12, COLOURS.stripe),
    box(0.25, 6, 0.25, 0, 14.5, 4, COLOURS.house),
    box(3, 0.15, 0.15, 0, 18, 4, COLOURS.house),
    box(0.2, 5, 0.2, 0, 4.5, 26, COLOURS.house),
  ];
  // Window bands on both sides of both decks (proud of the walls by 5 cm), and the lifeboats.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i++) parts.push(box(0.1, 1.2, 2, side * 6.2, 5.7, -22 + i * 3.1, COLOURS.window));
    for (let i = 0; i < 10; i++)
      parts.push(box(0.1, 1.3, 2.3, side * 5.5, 9.1, -19.5 + i * 3, COLOURS.window));
    for (const z of [-16, -4]) parts.push(box(1.5, 1.2, 5, side * 5.4, 12, z, COLOURS.stripe));
  }
  return merge(parts);
}

/** Size of the cart's body (m): its collider. */
const CART = { width: 2.3, height: 1.15, depth: 1 } as const;

/** A coffee cart: customers stand in front of it (+Z), the counter at 1.15 m, a striped awning over it. */
function cartGeometry(): THREE.BufferGeometry {
  const { width: w, height: h, depth: d } = CART;
  const parts: THREE.BufferGeometry[] = [
    box(w, h - 0.22, d, 0, 0.18, 0, COLOURS.cart),
    box(w + 0.16, 0.06, d + 0.24, 0, h - 0.04, 0.04, COLOURS.wood),
    box(w - 0.3, 0.42, 0.04, 0, 0.42, d / 2 + 0.01, COLOURS.panel),
    // Machine, cups, jars, a till.
    box(0.62, 0.42, 0.42, -0.6, h + 0.02, -0.12, COLOURS.steel),
    box(0.5, 0.06, 0.3, -0.6, h + 0.44, -0.12, COLOURS.window),
    box(0.26, 0.2, 0.24, 0.12, h + 0.02, -0.15, COLOURS.window),
    box(0.16, 0.24, 0.16, 0.5, h + 0.02, -0.2, COLOURS.jar),
    box(0.16, 0.2, 0.16, 0.72, h + 0.02, -0.2, COLOURS.stripe),
    paint(new THREE.CylinderGeometry(0.04, 0.03, 0.11, 10).translate(0.35, h + 0.075, 0.28), COLOURS.house),
    paint(new THREE.CylinderGeometry(0.04, 0.03, 0.11, 10).translate(0.47, h + 0.075, 0.25), COLOURS.house),
  ];
  for (const x of [-w / 2 + 0.05, w / 2 - 0.05])
    for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) parts.push(box(0.05, 1.3, 0.05, x, h, z, COLOURS.steel));
  // Awning: stripes sloping down toward the customers.
  const stripes = 8;
  const width = (w + 0.5) / stripes;
  for (let i = 0; i < stripes; i++) {
    const g = new THREE.BoxGeometry(width, 0.05, d + 0.9)
      .rotateX(0.2)
      .translate((i - (stripes - 1) / 2) * width, 2.5, 0.18);
    parts.push(paint(g, i % 2 === 0 ? COLOURS.awning : COLOURS.house));
  }
  // Wheels.
  for (const x of [-w / 2 + 0.3, w / 2 - 0.3])
    for (const z of [-d / 2 - 0.02, d / 2 + 0.02])
      parts.push(
        paint(
          new THREE.CylinderGeometry(0.2, 0.2, 0.07, 16).rotateX(Math.PI / 2).translate(x, 0.2, z),
          COLOURS.window,
        ),
      );
  return merge(parts);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** The cart's name board, lettered on a canvas. */
function cartSign(): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#23302f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f2d9a0';
    ctx.font = '700 52px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('COPPERLINE COFFEE', canvas.width / 2, canvas.height / 2 + 3, 480);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 0.356),
    new THREE.MeshStandardMaterial({ name: 'cartSign', map, roughness: 0.7 }),
  );
  mesh.position.set(0, 0.63, CART.depth / 2 + 0.035);
  return mesh;
}

let material: THREE.MeshStandardMaterial | null = null;
const geometries = new Map<SceneryModel, THREE.BufferGeometry>();
let sign: THREE.Mesh | null = null;

/** Mission scenery (models are built once and shared): a harbor ferry on the swell, a coffee cart. */
export class SceneryView {
  readonly root = new THREE.Group();
  /** Half extents of the box that keeps people out (base at the ground), or null. */
  readonly solid: readonly [number, number, number] | null;
  private time = 0;

  constructor(model: SceneryModel) {
    let geometry = geometries.get(model);
    if (!geometry) {
      geometry = model === 'ferry' ? ferryGeometry() : cartGeometry();
      geometries.set(model, geometry);
    }
    material ??= new THREE.MeshStandardMaterial({
      name: 'scenery',
      vertexColors: true,
      roughness: 0.6,
      metalness: 0.05,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = model;
    mesh.castShadow = model === 'coffeeCart';
    mesh.receiveShadow = true;
    this.root.add(mesh);
    if (model === 'coffeeCart') {
      sign ??= cartSign();
      this.root.add(sign.clone());
      this.solid = [CART.width / 2, 1.1, CART.depth / 2];
    } else this.solid = null;
  }

  /** Moves a ferry to (x, z) on the water; `dt` runs the swell. */
  sail(x: number, waterLevel: number, z: number, dt: number): void {
    this.time += dt;
    this.root.position.set(x, waterLevel + Math.sin(this.time * 0.6) * 0.12, z);
    this.root.children[0].rotation.set(
      Math.sin(this.time * 0.45) * 0.006,
      0,
      Math.sin(this.time * 0.5) * 0.012,
    );
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}
