import * as THREE from 'three';
import type { FixedSystem, RenderSystem } from '../../ecs/scheduler';
import { Transform, type TransformStore } from '../../ecs/transform';
import type { World } from '../../ecs/world';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { createFadingCharacterMaterial } from '../../rendering/materials/character-material';
import type { Onlooker } from '../../world/onlooker';
import type { ClipLibrary } from '../anim/clip';
import type { MotorEnvironment } from '../controller/character-motor';
import type { CharacterAppearance } from '../rig/appearance';
import { buildCharacter, buildNearDetail, disposeCharacter } from '../rig/character-mesh';
import { Arrivals } from './arrivals';
import { DYING_PUSH, NpcCharacter } from './npc-character';

/**
 * Why somebody is taken out of the world: too far away, more people than the hour asks for, dead for long, gone with
 * the vehicle they sat in, off duty, replaced by the crew that gets out, no longer needed by the story, or cleared
 * all at once (a respawn, a reset, a console command).
 */
export type RemovalReason = 'far' | 'surplus' | 'dead' | 'vehicle' | 'offDuty' | 'crew' | 'story' | 'cleared';

/** Pelvis this far below where it stood (m) with nothing under it: fell through unstreamed ground. */
const RESCUE_DROP = 2.5;
const WORLD_ONLY = interactionGroups(0xffff, Group.WORLD);
const SUPPORTS = interactionGroups(
  0xffff,
  Group.WORLD | Group.PROP | Group.VEHICLE | Group.DEBRIS | Group.SEABED,
);
/** Which ragdoll ends early when one more is needed. */
const BUDGET = {
  /** One that has lain still for this long (s). */
  still: 0.1,
  /** One the camera does not see: outside this angle (cosine) or farther away than this (m). */
  viewCos: 0.45,
  farAway: 70,
  /** Restless ones end after nine seconds, but not in the air (support within `support` m), unless it takes this long (s). */
  support: 0.6,
  patience: 20,
} as const;
const rescueHit = createRayHit();

const toBody = new THREE.Vector3();
const looking = new THREE.Vector3();

/** Owns NPCs: steps and renders them, removes the ones that wandered off, budgets ragdolls. */
export class NpcManager {
  readonly npcs: NpcCharacter[] = [];
  readonly listeners: { spawned: ((npc: NpcCharacter) => void)[]; removed: ((npc: NpcCharacter) => void)[] } =
    {
      spawned: [],
      removed: [],
    };
  /** At most this many ragdolls simulate at once (`makeRoom` when one more is needed). */
  maxRagdolls = 8;
  /**
   * Characters farther than `shadowCastDistance` from `shadowViewer` (the camera) cast no shadow:
   * at that range it is a few texels of the far cascade, and each caster costs a draw per cascade.
   */
  shadowViewer: THREE.Object3D | null = null;
  shadowCastDistance = Infinity;
  /** Beyond this distance from `shadowViewer` NPCs draw their far (simplified) mesh. */
  detailDistance = 24;
  /** Someone NPCs glance at when close (the player), or null. */
  attention: { x: number; z: number } | null = null;
  /** What the player sees (nobody looks without one: tests). */
  onlooker: Onlooker | null = null;
  /** How many were removed for which reason, and how many of them before the eyes of the player (probe). */
  readonly removals: Partial<Record<RemovalReason, { total: number; seen: number }>> = {};
  private readonly arrivals: Arrivals;
  private readonly transforms: TransformStore;
  private readonly ragdolls: NpcCharacter[] = [];
  private readonly probe = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly env: MotorEnvironment,
    private readonly world: World,
    private readonly scene: THREE.Scene,
    private readonly clips: ClipLibrary,
    /** Shared by every NPC (the scene links it to the city's lamp and weather uniforms). */
    readonly material: THREE.Material,
  ) {
    this.transforms = world.soa(Transform);
    this.arrivals = new Arrivals(() => createFadingCharacterMaterial(material));
  }

  get transformStore(): TransformStore {
    return this.transforms;
  }

  get activeRagdolls(): number {
    return this.ragdolls.length;
  }

  /**
   * With somebody watching, a person starts with the far mesh. The near one takes several milliseconds, so the
   * render system builds one per frame, for the nearest who comes within `detailDistance` without it.
   */
  spawn(appearance: CharacterAppearance, x: number, y: number, z: number): NpcCharacter {
    const npc = new NpcCharacter(
      this.physics,
      this.env,
      this.world,
      this.clips,
      appearance,
      this.material,
      x,
      y,
      z,
      this.shadowViewer !== null,
    );
    this.scene.add(npc.view.root);
    this.npcs.push(npc);
    for (const listener of this.listeners.spawned) listener(npc);
    return npc;
  }

  /** A shader warm-up for somebody who is just appearing: shows one of them, returns the clean-up. */
  warmUp(look: CharacterAppearance, at: THREE.Vector3): () => void {
    const rig = buildCharacter(look, createFadingCharacterMaterial(this.material), { lazyNear: true });
    rig.far.position.set(at.x, at.y, at.z - 8);
    this.scene.add(rig.far);
    return () => {
      rig.far.removeFromParent();
      disposeCharacter(rig);
    };
  }

  /** Lets somebody become visible little by little: they came into being far away in plain view. */
  fadeIn(npc: NpcCharacter): void {
    this.arrivals.add(npc);
  }

  /** The player would see it if they were gone now. */
  inSight(npc: NpcCharacter): boolean {
    const { x, y, z } = npc.feet;
    return this.onlooker?.sees(x, y, z, npc.knockedDown ? 0.5 : 1.75, npc.knockedDown ? 0.9 : 0.3) ?? false;
  }

  remove(npc: NpcCharacter, why: RemovalReason): void {
    const i = this.npcs.indexOf(npc);
    if (i < 0) return;
    const count = (this.removals[why] ??= { total: 0, seen: 0 });
    count.total++;
    if (this.inSight(npc)) count.seen++;
    this.arrivals.forget(npc);
    this.npcs.splice(i, 1);
    const r = this.ragdolls.indexOf(npc);
    if (r >= 0) this.ragdolls.splice(r, 1);
    npc.ragdoll?.dispose();
    npc.ragdoll = null;
    npc.handTo('nobody');
    for (const listener of this.listeners.removed) listener(npc);
    npc.view.root.removeFromParent();
    disposeCharacter(npc.view.rig);
    npc.motor.dispose();
    this.world.destroyDeferred(npc.entity);
  }

  /** Knocks an NPC over as a ragdoll with the given velocity; over the budget they sink down until one is free. */
  knockDown(npc: NpcCharacter, vx: number, vy: number, vz: number): void {
    if (npc.ragdoll) {
      npc.ragdoll.push(vx, vy, vz);
      return;
    }
    if (this.ragdolls.length >= this.maxRagdolls && !this.makeRoom()) {
      npc.sinkDown(vx, vz);
      return;
    }
    npc.startRagdoll(this.physics, vx, vy, vz);
    this.ragdolls.push(npc);
  }

  /** Someone who lies still can be moved again, if a ragdoll is free. */
  loosen(npc: NpcCharacter): void {
    if (npc.ragdoll || !npc.liesStill) return;
    if (this.ragdolls.length >= this.maxRagdolls && !this.makeRoom()) return;
    npc.startRagdoll(this.physics, 0, 0, 0);
    this.ragdolls.push(npc);
  }

  /** Ends one ragdoll early: the one that has lain still for longest, else the farthest one nobody sees. */
  private makeRoom(): boolean {
    let best = -1;
    let most: number = BUDGET.still;
    this.ragdolls.forEach(({ ragdoll }, i) => {
      if (!ragdoll || ragdoll.stillTime <= most) return;
      best = i;
      most = ragdoll.stillTime;
    });
    const still = best >= 0;
    if (!still) {
      most = 0;
      this.ragdolls.forEach(({ ragdoll }, i) => {
        const d = ragdoll ? this.distanceUnseen(ragdoll.pelvis(this.probe)) : 0;
        if (d <= most) return;
        best = i;
        most = d;
      });
    }
    if (best < 0) return false;
    this.ragdolls[best].freeze(still ? 'here' : 'ground');
    this.ragdolls.splice(best, 1);
    return true;
  }

  /** Distance from the camera if it does not look there, else 0. */
  private distanceUnseen(p: { x: number; y: number; z: number }): number {
    const camera = this.shadowViewer;
    if (!camera) return 0;
    toBody.set(p.x, p.y, p.z).sub(camera.position);
    const d = toBody.length();
    const ahead = toBody.dot(looking.set(0, 0, -1).applyQuaternion(camera.quaternion));
    return ahead < d * BUDGET.viewCos || d > BUDGET.farAway ? d : 0;
  }

  /** Nothing below that could carry it: it is still in the air, or rides on something that throws it about. */
  private isFalling(npc: NpcCharacter): boolean {
    const r = npc.ragdoll;
    if (!r || r.landed || r.age > BUDGET.patience) return false;
    const p = r.pelvis(this.probe);
    return !this.physics.castRay(p.x, p.y, p.z, 0, -1, 0, BUDGET.support, rescueHit, SUPPORTS);
  }

  /**
   * A ragdoll far below where it stood with no ground under it (none streamed there, or it slipped
   * through): it would fall forever, out of sight. Bodies that sank in the water are left alone.
   */
  private fellThrough(npc: NpcCharacter): boolean {
    const r = npc.ragdoll;
    if (!r) return false;
    const p = r.pelvis(this.probe);
    if (p.y > npc.standY - RESCUE_DROP || this.env.isWater(p.x, p.z)) return false;
    return !this.physics.castRay(p.x, p.y + 0.5, p.z, 0, -1, 0, 60, rescueHit, WORLD_ONLY);
  }

  /** Removes NPCs farther than `radius` from (x, z) that nobody else manages (the ground ends there). */
  cull(x: number, z: number, radius: number): void {
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const npc = this.npcs[i];
      if (npc.state === 'seated' || npc.driven || npc.pinned) continue;
      const p = npc.motor.position;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 > radius * radius) this.remove(npc, 'far');
    }
  }

  createFixedSystem(): FixedSystem {
    return {
      name: 'npcs',
      phase: 'prePhysics',
      fixedUpdate: (ctx): void => {
        for (const npc of this.npcs) {
          const k = npc.pendingKnock;
          if (k) {
            npc.pendingKnock = null;
            this.knockDown(npc, k.vx, k.vy, k.vz);
            if (!npc.ragdoll) npc.pendingKnock = k;
          }
          npc.step(ctx.dt, this.transforms);
          // Where nobody else sees to it they get up by themselves; and those who sprang out of a car badly hurt go down.
          if (npc.controlledBy === 'nobody' && npc.state === 'down' && npc.timer <= 0) npc.getUp();
          if (npc.injury.severe && npc.state === 'flee') this.knockDown(npc, 0, 0, 0);
          // Crumpled: the ragdoll takes the fall, the blow pushing the part it hit.
          if (npc.state === 'dying' && npc.timer <= 0) {
            const k = npc.deathPush;
            this.knockDown(npc, k.x * DYING_PUSH, 0.2, k.z * DYING_PUSH);
            npc.ragdoll?.pushPart(npc.deathBone, k.x * DYING_PUSH, 0, k.z * DYING_PUSH);
          }
        }
        // Settled ragdolls freeze into a lying pose; one that fell through the world lies where it stood.
        for (let i = this.ragdolls.length - 1; i >= 0; i--) {
          const npc = this.ragdolls[i];
          const fell = this.fellThrough(npc);
          if (fell || ((npc.ragdoll?.settled ?? true) && !this.isFalling(npc))) {
            npc.freeze(fell ? 'stand' : 'here');
            this.ragdolls.splice(i, 1);
          }
        }
      },
    };
  }

  createRenderSystem(): RenderSystem {
    return {
      name: 'npcViews',
      phase: 'animation',
      renderUpdate: (ctx): void => {
        for (const npc of this.npcs) npc.render(ctx);
        this.arrivals.update(ctx.frameSeconds);
        const viewer = this.shadowViewer;
        if (!viewer) return;
        const r2 = this.shadowCastDistance * this.shadowCastDistance;
        const near2 = this.detailDistance * this.detailDistance;
        const vx = viewer.position.x;
        const vy = viewer.position.y;
        const vz = viewer.position.z;
        let next: NpcCharacter | null = null;
        let nextD2 = near2;
        for (const npc of this.npcs) {
          const p = npc.view.root.position;
          const d2 = (p.x - vx) ** 2 + (p.z - vz) ** 2;
          npc.view.setCastShadow(d2 < r2);
          const away2 = d2 + (p.y - vy) ** 2;
          const near = away2 < near2;
          if (away2 < nextD2 && !npc.view.rig.nearBuilt) {
            next = npc;
            nextD2 = away2;
          }
          npc.view.setDetail(near);
          npc.updateGaze(ctx.frameSeconds, near ? this.attention : null);
        }
        if (next) {
          buildNearDetail(next.view.rig);
          next.view.setDetail(true);
        }
      },
    };
  }
}
