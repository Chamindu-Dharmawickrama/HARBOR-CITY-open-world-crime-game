import * as THREE from 'three';

/** What a mark looks like: rubber on the road, or loose ground pushed aside. */
export type MarkKind = 'rubber' | 'furrow';

const MARKS = {
  /** A new piece is laid once the wheel has come this far (m) … */
  piece: 0.3,
  /** … and a jump farther than this begins a new mark (m). */
  jump: 3,
  /** Height above the ground (m); the depth offset of the material does the rest. */
  lift: 0.008,
  /** They fade between these distances from the camera (m). */
  fadeFrom: 70,
  gone: 110,
  /** The oldest share of a full buffer fades, so that no mark vanishes at once. */
  ageing: 0.15,
} as const;

/** The end of a mark that is being laid. One per wheel. */
export class Trail {
  /** A mark is being laid. */
  on = false;
  /** Where its end is, and how dark. */
  x = 0;
  y = 0;
  z = 0;
  strength = 0;
  /** Length so far (m). */
  length = 0;
  /** Left and right corner of its end (from the second piece on). */
  readonly edge = new Float32Array(6);
}

/** Where a tyre touches the ground and how it stands there. */
export interface Footprint {
  x: number;
  y: number;
  z: number;
  /** Normal of the ground. */
  nx: number;
  ny: number;
  nz: number;
  /** Heading of the tyre. */
  hx: number;
  hz: number;
  /** Width of the tyre and length of the patch that touches the ground (m). */
  width: number;
  length: number;
}

const VERTEX = /* glsl */ `
attribute vec3 aPlace;
attribute vec2 aLook;
uniform float uNewest;
uniform float uCapacity;
varying vec3 vMark;
varying float vFurrow;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = viewMatrix * vec4(position, 1.0);
  float age = (uNewest - aPlace.z) / uCapacity;
  float seen = (1.0 - smoothstep(${MARKS.fadeFrom.toFixed(1)}, ${MARKS.gone.toFixed(1)}, -mvPosition.z))
    * (1.0 - smoothstep(${(1 - MARKS.ageing).toFixed(2)}, 1.0, age));
  vMark = vec3(aPlace.xy, aLook.x * seen);
  vFurrow = aLook.y;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vMark;
varying float vFurrow;
#include <fog_pars_fragment>
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}
void main() {
  float side = abs(vMark.x);
  float edge = 1.0 - smoothstep(0.75, 1.0, side);
  // Rubber: the shoulders of the tyre press hardest, the grooves of the tread stay lighter.
  float groove = smoothstep(0.1, 0.3, abs(fract(vMark.x * 2.0) - 0.5));
  float worn = 0.8 + 0.2 * noise(vec2(vMark.x * 6.0, vMark.y * 1.3));
  float rubber = (0.62 + 0.2 * side + 0.18 * groove) * worn;
  // Loose ground: torn up here and there, with the bars of the tread across it.
  float torn = smoothstep(0.15, 0.75, noise(vec2(vMark.x * 2.0 + 7.0, vMark.y * 5.0)));
  float bars = 0.75 + 0.25 * smoothstep(0.1, 0.3, abs(fract(vMark.y * 8.0 + side * 0.6) - 0.5));
  float a = vMark.z * edge * mix(rubber * 0.86, (0.35 + 0.65 * torn) * bars * 0.7, vFurrow);
  if (a < 0.004) discard;
  // Nearly black: a mark darkens what it lies on, by day and by night.
  gl_FragColor = vec4(mix(vec3(0.004), vec3(0.012, 0.008, 0.005), vFurrow), a);
  #include <fog_fragment>
}`;

const side = new THREE.Vector3();
const normal = new THREE.Vector3();

/**
 * Marks of tyres on the ground: ribbons in one ring buffer, drawn as one mesh however many there are. When
 * the buffer is full the oldest piece makes room for the newest.
 */
export class GroundMarks {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Pieces laid so far, and their length together (m). */
  laid = 0;
  metres = 0;
  private uploaded = 0;
  private readonly position: THREE.BufferAttribute;
  /** Across the mark (−1 … 1), along it (m), number of the piece. */
  private readonly place: THREE.BufferAttribute;
  /** How dark (0 … 1), and 1 for a furrow. */
  private readonly look: THREE.BufferAttribute;
  private readonly newest = { value: 0 };

  /** `capacity`: pieces kept, at most 16,383 (16-bit index). */
  constructor(readonly capacity: number) {
    const geometry = new THREE.BufferGeometry();
    const attribute = (size: number): THREE.BufferAttribute =>
      new THREE.BufferAttribute(new Float32Array(capacity * 4 * size), size).setUsage(THREE.DynamicDrawUsage);
    this.position = attribute(3);
    this.place = attribute(3);
    this.look = attribute(2);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('aPlace', this.place);
    geometry.setAttribute('aLook', this.look);
    const index = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const v = i * 4;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6);
    }
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      name: 'groundMarks',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      fog: true,
    });
    material.uniforms['uNewest'] = this.newest;
    material.uniforms['uCapacity'] = { value: capacity };
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'groundMarks';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 1;
  }

  /** Pieces that are drawn. */
  get count(): number {
    return Math.min(this.laid, this.capacity);
  }

  /**
   * The wheel of `trail` touches the ground here and leaves a mark of `strength` (0 … 1; 0 ends the mark).
   * Between two calls the mark follows the straight line.
   */
  lay(trail: Trail, at: Footprint, strength: number, kind: MarkKind): void {
    if (!trail.on) {
      if (strength > 0) this.begin(trail, at);
      return;
    }
    const dx = at.x - trail.x;
    const dy = at.y - trail.y;
    const dz = at.z - trail.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance > MARKS.jump) {
      trail.on = false;
      if (strength > 0) this.begin(trail, at);
      return;
    }
    if (strength === 0 && (trail.strength === 0 || distance < 0.02)) {
      trail.on = false;
      return;
    }
    if (strength > 0 && distance < MARKS.piece) return;
    // A tyre that slides sideways smears its length instead of its width.
    const along = Math.min(1, Math.abs(dx * at.hx + dz * at.hz) / distance);
    const half = (at.width * along + at.length * Math.sqrt(1 - along * along)) / 2;
    normal.set(at.nx, at.ny, at.nz);
    side.set(dx, dy, dz).cross(normal).normalize().multiplyScalar(half);
    normal.multiplyScalar(MARKS.lift);
    const { edge } = trail;
    if (trail.length === 0) setEnd(edge, trail);
    const piece = this.laid % this.capacity;
    const v = piece * 4;
    const p = this.position.array;
    p.set(edge, v * 3);
    setEnd(edge, at);
    p.set(edge, v * 3 + 6);
    const furrow = kind === 'furrow' ? 1 : 0;
    for (let i = 0; i < 4; i++) {
      const end = i > 1;
      this.place.setXYZ(v + i, i % 2 === 0 ? -1 : 1, trail.length + (end ? distance : 0), this.laid);
      this.look.setXY(v + i, end ? strength : trail.strength, furrow);
    }
    this.laid++;
    this.metres += distance;
    trail.length += distance;
    trail.x = at.x;
    trail.y = at.y;
    trail.z = at.z;
    trail.strength = strength;
    if (strength === 0) trail.on = false;
  }

  /** The wheel has left the ground. */
  lift(trail: Trail): void {
    trail.on = false;
  }

  clear(): void {
    this.laid = this.uploaded = this.metres = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }

  /** Once per picture: sends what is new to the graphics card. */
  update(): void {
    const fresh = Math.min(this.laid - this.uploaded, this.capacity);
    if (fresh === 0) return;
    this.uploaded = this.laid;
    const end = this.laid % this.capacity;
    const first = end - fresh;
    for (const attribute of [this.position, this.place, this.look]) {
      const size = attribute.itemSize * 4;
      if (first >= 0) attribute.addUpdateRange(first * size, fresh * size);
      else {
        // (A length of 0 would mean everything.)
        if (end > 0) attribute.addUpdateRange(0, end * size);
        attribute.addUpdateRange((this.capacity + first) * size, -first * size);
      }
      attribute.needsUpdate = true;
    }
    this.newest.value = this.laid;
    this.mesh.geometry.setDrawRange(0, this.count * 6);
  }

  private begin(trail: Trail, at: Footprint): void {
    trail.on = true;
    trail.x = at.x;
    trail.y = at.y;
    trail.z = at.z;
    trail.length = 0;
    trail.strength = 0;
  }
}

/** Both corners of an end: `side` to the left and right of `at`, a little above the ground (`normal`). */
function setEnd(
  edge: Float32Array,
  at: { readonly x: number; readonly y: number; readonly z: number },
): void {
  const x = at.x + normal.x;
  const y = at.y + normal.y;
  const z = at.z + normal.z;
  edge[0] = x - side.x;
  edge[1] = y - side.y;
  edge[2] = z - side.z;
  edge[3] = x + side.x;
  edge[4] = y + side.y;
  edge[5] = z + side.z;
}
