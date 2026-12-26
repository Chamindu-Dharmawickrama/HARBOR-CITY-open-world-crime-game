import * as THREE from 'three';
import { lerp } from '../../core/math';
import { bindToBody, bodySkeleton } from '../../rendering/body-skeleton';
import { FADE_SECONDS } from '../../rendering/fading';
import { SHADOW_PROXY_LAYER } from '../../rendering/shadow-layers';
import type { WheelState } from '../sim/raycast-vehicle';
import type { VehicleDef } from '../vehicle-def';
import {
  createLightMaterial,
  type LightUniforms,
  type VehicleMaterials,
  type VehiclePaint,
} from './vehicle-materials';
import type { VehicleModel } from './vehicle-mesh';

export type { VehicleMaterials } from './vehicle-materials';

export type GlassState = 'intact' | 'cracked' | 'shattered';

const DOOR_OPEN = 1.15;
/** Steering-wheel turns per road-wheel angle (visual). */
const STEERING_RATIO = 7;
const steerQ = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);

/** Deterministic 0..1 from an integer seed and a channel (no Math.random). */
function hash01(seed: number, channel: number): number {
  let h = (seed * 0x9e3779b1 + channel * 0x85ebca77) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * The visible vehicle: one skinned mesh (paint / glass / lights groups) whose bones carry the
 * hinged doors, wheel hubs (steer, suspension travel, brakes) with spinning wheels, the steering
 * wheel and a bike's fork. Two levels of detail share the skeleton: near (interior, brakes,
 * see-through glass) and far (coarse shell, opaque glass); the shadow always comes from the far
 * geometry on a single-material proxy (one draw per cascade). The paint material is the
 * vehicle's own (colour, metal flake, grime); lights are driven by per-vehicle uniforms.
 */
export class VehicleView {
  readonly root = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh;
  readonly shadowCaster: THREE.SkinnedMesh;
  readonly bones: THREE.Bone[];
  readonly lights: LightUniforms;
  readonly lightMaterial: THREE.Material;
  /** Near paint (two-sided: the inside of the shell shows through the glass). */
  readonly paint: VehiclePaint;
  /** Far paint: the same uniforms, front faces only. */
  readonly farPaint: VehiclePaint;
  glass: GlassState = 'intact';
  burnt = false;
  /** Showing the detailed mesh. */
  near = false;
  /** Current and target opening of each door (0 = shut, 1 = open). */
  readonly doorOpen: number[];
  readonly doorTarget: number[];
  private readonly rest: THREE.Vector3[];
  private blink = 0;
  private nearGeometry: THREE.BufferGeometry;
  private geometryOwned = false;
  /** Suspension, steering, turn and size of each wheel as last drawn. */
  private readonly wheelDrawn: Float64Array;
  private steeredTo = 0;
  /** Materials of the far shell while it fades in, and how much of it is there. */
  private arriving: { materials: THREE.Material[]; age: number } | null = null;

  constructor(
    readonly model: VehicleModel,
    readonly def: VehicleDef,
    private readonly materials: VehicleMaterials,
    colour: number = def.colours[0],
    seed = 0,
  ) {
    const light = createLightMaterial();
    this.lights = light.uniforms;
    this.lightMaterial = light.material;
    this.paint = materials.createPaint(colour);
    this.farPaint = materials.createPaint(colour, this.paint);
    this.styleFinish(seed);
    this.nearGeometry = model.geometry;
    this.mesh = new THREE.SkinnedMesh(model.farGeometry, [this.farPaint, materials.farGlass, light.material]);
    this.mesh.name = `vehicle:${def.id}`;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.bones = model.bones.map((b) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      return bone;
    });
    this.rest = model.bones.map((b) => {
      const parent = b.parent >= 0 ? model.bones[b.parent] : undefined;
      return new THREE.Vector3(b.x - (parent?.x ?? 0), b.y - (parent?.y ?? 0), b.z - (parent?.z ?? 0));
    });
    model.bones.forEach((b, i) => {
      const bone = this.bones[i];
      bone.position.copy(this.rest[i]);
      if (b.parent >= 0) this.bones[b.parent].add(bone);
    });
    // Parked and stopped cars keep their bone texture (the proxy below shares the skeleton).
    bindToBody(this.mesh, bodySkeleton(this.bones));
    this.mesh.boundingSphere = model.bounds.clone();
    this.root.add(this.mesh);
    // It has the transform of the mesh (root + lean).
    this.shadowCaster = new THREE.SkinnedMesh(model.farGeometry, materials.paint);
    this.shadowCaster.name = `vehicleShadow:${def.id}`;
    this.shadowCaster.layers.set(SHADOW_PROXY_LAYER);
    this.shadowCaster.castShadow = true;
    bindToBody(this.shadowCaster, this.mesh.skeleton);
    this.shadowCaster.boundingSphere = model.bounds.clone();
    this.root.add(this.shadowCaster);
    this.doorOpen = model.doors.map(() => 0);
    this.doorTarget = model.doors.map(() => 0);
    this.wheelDrawn = new Float64Array(model.wheelBones.length * 4).fill(NaN);
  }

  setTransform(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): void {
    this.root.position.set(x, y, z);
    this.root.quaternion.set(qx, qy, qz, qw);
  }

  /** Two-wheelers: visual lean (+ = left) about the tire contact line. */
  setLean(lean: number): void {
    this.mesh.rotation.z = -lean;
    this.shadowCaster.rotation.z = -lean;
  }

  /** Near (interior, see-through glass) or far (coarse shell) geometry. */
  setDetail(near: boolean): void {
    if (near === this.near) return;
    this.endFade();
    this.near = near;
    this.mesh.geometry = near ? this.nearGeometry : this.model.farGeometry;
    if (this.burnt) return;
    this.setMaterial(0, near ? this.paint : this.farPaint);
    this.applyGlass();
  }

  /**
   * Wheels follow the simulation: spin, steering, suspension travel. A detached wheel vanishes; the hub with
   * its brake disc stays. `alpha`: between the last two steps.
   */
  updateWheels(wheels: readonly WheelState[], alpha: number): void {
    const model = this.model;
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      const length = lerp(w.was.suspensionLength, w.suspensionLength, alpha);
      const steer = lerp(w.was.steer, w.steer, alpha);
      const rotation = lerp(w.was.rotation, w.rotation, alpha);
      const spinIndex = model.wheelBones[i];
      if (spinIndex === undefined) continue;
      const size = w.detached ? 0.0001 : w.flat ? 0.86 : 1;
      if (!this.wheelMoved(i, length, steer, rotation, size)) continue;
      const spin = this.bones[spinIndex];
      const hubIndex = model.hubBones[i] ?? -1;
      const carrier = hubIndex >= 0 ? this.bones[hubIndex] : spin;
      // A flat tyre: the wheel sits a little smaller on its rim.
      spin.scale.setScalar(size);
      const forkBone = model.forkBone;
      if (forkBone >= 0 && i === 0) {
        // Bike: the fork steers; the wheel just spins (and travels) inside it.
        const rest = this.rest[spinIndex];
        this.bones[forkBone].quaternion.setFromAxisAngle(Y, steer);
        spin.position.set(rest.x, rest.y + (w.hy - length - this.def.wheelRadius) * 0.6, rest.z);
        spin.quaternion.setFromAxisAngle(X, rotation);
        continue;
      }
      if (hubIndex >= 0) {
        // The hub (brake disc, caliper) steers and travels; only the wheel spins.
        const rest = this.rest[hubIndex];
        carrier.position.set(rest.x, w.hy - length, rest.z);
        carrier.quaternion.setFromAxisAngle(Y, steer);
        spin.quaternion.setFromAxisAngle(X, rotation);
        continue;
      }
      const rest = this.rest[spinIndex];
      spin.position.set(rest.x, w.hy - length, rest.z);
      steerQ.setFromAxisAngle(Y, steer);
      spin.quaternion.setFromAxisAngle(X, rotation).premultiply(steerQ);
    }
    const steering = model.steering;
    if (steering && wheels.length > 0) {
      const steer = lerp(wheels[0].was.steer, wheels[0].steer, alpha);
      if (steer === this.steeredTo) return;
      this.steeredTo = steer;
      this.bones[steering.bone].quaternion.setFromAxisAngle(steering.axis, steer * STEERING_RATIO);
    }
  }

  /** Is the wheel drawn otherwise than last time? Those of parked cars are not. */
  private wheelMoved(i: number, length: number, steer: number, rotation: number, size: number): boolean {
    const d = this.wheelDrawn;
    const o = i * 4;
    if (d[o] === length && d[o + 1] === steer && d[o + 2] === rotation && d[o + 3] === size) return false;
    d[o] = length;
    d[o + 1] = steer;
    d[o + 2] = rotation;
    d[o + 3] = size;
    return true;
  }

  /** Just appearing: only partly there. */
  get fading(): boolean {
    return this.arriving !== null;
  }

  /** Lets it become visible little by little: it came into being far away in plain view. */
  fadeIn(): void {
    if (this.near || this.burnt || this.arriving) return;
    const materials = this.materials.createFading(this.paint, this.lights);
    this.arriving = { materials, age: 0 };
    materials.forEach((m, i) => this.setMaterial(i, m));
  }

  private endFade(): void {
    if (!this.arriving) return;
    for (const m of this.arriving.materials) m.dispose();
    this.arriving = null;
    this.setMaterial(0, this.farPaint);
    this.setMaterial(2, this.lightMaterial);
    this.applyGlass();
  }

  /** Door swing (opens outward about its front hinge), and becoming visible. */
  update(dt: number): void {
    if (this.arriving) {
      this.arriving.age += dt;
      for (const m of this.arriving.materials) m.opacity = this.arriving.age / FADE_SECONDS;
      if (this.arriving.age >= FADE_SECONDS) this.endFade();
    }
    const doors = this.model.doors;
    for (let i = 0; i < doors.length; i++) {
      const target = this.doorTarget[i];
      let open = this.doorOpen[i];
      if (open === target) continue;
      open += Math.max(-dt * 3, Math.min(dt * 3, target - open));
      this.doorOpen[i] = open;
      const door = doors[i];
      if (!door) continue;
      const eased = open * open * (3 - 2 * open);
      this.bones[door.bone].quaternion.setFromAxisAngle(Y, -door.side * eased * DOOR_OPEN);
    }
    this.blink = (this.blink + dt) % 1;
  }

  /** Light states: headlights level, brake, reverse, indicators (blinking), light bar. */
  setLights(
    head: number,
    brake: boolean,
    reverse: boolean,
    left: boolean,
    right: boolean,
    bar: boolean,
    barPhase: number,
  ): void {
    const on = this.blink < 0.5 ? 1 : 0;
    const l = this.lights;
    l.uHead.value = this.burnt ? 0 : head;
    l.uBrake.value = brake && !this.burnt ? 1 : 0;
    l.uReverse.value = reverse && !this.burnt ? 1 : 0;
    l.uIndicatorLeft.value = left && !this.burnt ? on : 0;
    l.uIndicatorRight.value = right && !this.burnt ? on : 0;
    l.uBarOn.value = bar && !this.burnt ? 1 : 0;
    l.uBar.value = barPhase;
  }

  /** Which corners have lost their lamps (1: broken; front left, front right, rear left, rear right). */
  setLamps(broken: readonly [number, number, number, number]): void {
    this.lights.uBroken.value.set(...broken);
  }

  setGlass(state: GlassState): void {
    if (this.burnt) return;
    this.endFade();
    this.glass = state;
    this.applyGlass();
  }

  /** Wreck: burnt paint, no glass, dark lights. */
  setBurnt(): void {
    this.endFade();
    this.burnt = true;
    const m = this.materials;
    this.setMaterial(0, m.burnt);
    this.setMaterial(1, m.hidden);
    this.setMaterial(2, m.burnt);
  }

  /** Copy-on-write detailed geometry (dents) — the shared model geometry is cloned on first use. */
  ownGeometry(): THREE.BufferGeometry {
    if (!this.geometryOwned) {
      this.nearGeometry = this.model.geometry.clone();
      this.geometryOwned = true;
      if (this.near) this.mesh.geometry = this.nearGeometry;
    }
    return this.nearGeometry;
  }

  /** New paint (Fresh Coat): the colour changes and the dents are gone. */
  repaint(colour: number): void {
    this.paint.paintUniforms.uPaint.value.setHex(colour, THREE.SRGBColorSpace);
    this.paint.paintUniforms.uDirt.value *= 0.3;
    if (this.geometryOwned) this.nearGeometry.dispose();
    this.geometryOwned = false;
    this.nearGeometry = this.model.geometry;
    if (this.near) this.mesh.geometry = this.nearGeometry;
    if (!this.burnt) this.setGlass('intact');
  }

  get hasOwnGeometry(): boolean {
    return this.geometryOwned;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.endFade();
    this.lightMaterial.dispose();
    this.paint.dispose();
    this.farPaint.dispose();
    if (this.geometryOwned) this.nearGeometry.dispose();
  }

  /** Metal flake and road grime vary per vehicle (work and service vehicles are kept clean). */
  private styleFinish(seed: number): void {
    const u = this.paint.paintUniforms;
    u.uPaintMetal.value = hash01(seed, 1) < 0.55 ? 0.45 + 0.4 * hash01(seed, 2) : 0.04;
    const service = this.def.lightBar;
    const dirt = hash01(seed, 3);
    u.uDirt.value = service ? 0.06 + 0.12 * dirt : 0.05 + 0.55 * dirt * dirt;
  }

  private applyGlass(): void {
    const m = this.materials;
    const state = this.glass;
    const intact = this.near ? m.glass : m.farGlass;
    this.setMaterial(1, state === 'intact' ? intact : state === 'cracked' ? m.crackedGlass : m.hidden);
  }

  private setMaterial(index: number, material: THREE.Material): void {
    const list = this.mesh.material as THREE.Material[];
    list[index] = material;
  }
}
