import type * as THREE from 'three';
import { FADE_SECONDS } from '../../rendering/fading';
import type { NpcCharacter } from './npc-character';

interface Arriving {
  readonly npc: NpcCharacter;
  readonly material: THREE.Material;
  age: number;
}

/** People who came into being where the player may be looking, far away: they become visible little by little. */
export class Arrivals {
  private readonly arriving: Arriving[] = [];
  private readonly spare: THREE.Material[] = [];

  constructor(private readonly createMaterial: () => THREE.Material) {}

  add(npc: NpcCharacter): void {
    const material = this.spare.pop() ?? this.createMaterial();
    material.opacity = 0;
    npc.view.fade(material);
    this.arriving.push({ npc, material, age: 0 });
  }

  /** Also when somebody has come close: the detailed body does not fade. */
  update(dt: number): void {
    for (let i = this.arriving.length - 1; i >= 0; i--) {
      const a = this.arriving[i];
      a.age += dt;
      a.material.opacity = a.age / FADE_SECONDS;
      if (a.age >= FADE_SECONDS || a.npc.view.near) this.end(i);
    }
  }

  forget(npc: NpcCharacter): void {
    const i = this.arriving.findIndex((a) => a.npc === npc);
    if (i >= 0) this.end(i);
  }

  private end(i: number): void {
    const [{ npc, material }] = this.arriving.splice(i, 1);
    npc.view.fade(null);
    this.spare.push(material);
  }
}
