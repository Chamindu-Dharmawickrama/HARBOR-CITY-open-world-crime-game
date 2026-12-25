import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RenderSystem } from '../../ecs/scheduler';
import type { HandItem } from '../anim/clip';
import { BONE_INDEX } from '../rig/skeleton-def';
import type { NpcManager } from './npc-manager';

/** So many of them are drawn at once: the people near by who hold something. */
const MOST = 10;
/** The palm in the axes of the hand: past the wrist, on the side of the body (m). */
const PALM = new THREE.Vector3(0.022, -0.085, 0.012);

type Box = readonly [
  size: readonly [number, number, number],
  at: readonly [number, number, number],
  colour: number,
];

/** Flat in the palm: thickness across it, length along the hand. */
const BOXES: Record<HandItem, readonly Box[]> = {
  phone: [
    [[0.009, 0.15, 0.072], [0, 0, 0], 0x17181b],
    [[0.002, 0.136, 0.064], [0.005, 0, 0], 0x9fb4c8],
  ],
  // A roll, half wrapped in paper.
  snack: [
    [[0.05, 0.05, 0.07], [0.012, 0, 0.045], 0xb98a4e],
    [[0.056, 0.056, 0.075], [0.012, 0, -0.02], 0xe9e4d8],
  ],
};

function build(boxes: readonly Box[]): THREE.BufferGeometry {
  const parts = boxes.map(([size, at, hex]) => {
    const g = new THREE.BoxGeometry(...size).translate(...at);
    g.deleteAttribute('uv');
    const colour = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
    const c = new Uint8Array(g.getAttribute('position').count * 3);
    for (let i = 0; i < c.length; i++) c[i] = Math.round(colour.toArray()[i % 3] * 255);
    g.setAttribute('color', new THREE.Uint8BufferAttribute(c, 3, true));
    return g;
  });
  return mergeGeometries(parts);
}

/** Phones and snacks in the hands of people near by who use them (see `Clip.holds`). */
export class HandItems {
  private readonly geometry = { phone: build(BOXES.phone), snack: build(BOXES.snack) };
  private readonly meshes: THREE.Mesh[] = [];

  /** `material`: vertex colours (that of the weapons: nothing new to compile). */
  constructor(
    private readonly people: NpcManager,
    scene: THREE.Scene,
    material: THREE.Material,
  ) {
    for (let i = 0; i < MOST; i++) {
      const mesh = new THREE.Mesh(this.geometry.phone, material);
      mesh.name = 'handItem';
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      this.meshes.push(mesh);
    }
  }

  /** How many are drawn. */
  get shown(): number {
    return this.meshes.filter((m) => m.visible).length;
  }

  /** After people have been posed. */
  createRenderSystem(): RenderSystem {
    return { name: 'handItems', phase: 'animation', renderUpdate: () => this.update() };
  }

  private update(): void {
    let n = 0;
    for (const { view, animator, knockedDown } of this.people.npcs) {
      const item = view.near && !knockedDown ? animator.gestures.holds : null;
      if (!item || n >= MOST) continue;
      const mesh = this.meshes[n++];
      mesh.geometry = this.geometry[item];
      view.boneRotation(BONE_INDEX.handR, mesh.quaternion);
      view.bonePosition(BONE_INDEX.handR, mesh.position);
      mesh.position.add(palm.copy(PALM).multiplyScalar(view.scale).applyQuaternion(mesh.quaternion));
      mesh.updateMatrix();
      mesh.matrixWorld.copy(mesh.matrix);
      mesh.visible = true;
    }
    for (; n < MOST; n++) this.meshes[n].visible = false;
  }
}

const palm = new THREE.Vector3();
