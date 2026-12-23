import type { Collider } from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { NpcManager } from '../../characters/npc/npc-character';
import type { PlayerCharacter } from '../../characters/player/player-character';
import type { CharacterView } from '../../characters/rig/character-view';
import { BONE_INDEX, type BoneName } from '../../characters/rig/skeleton-def';
import { Group, interactionGroups } from '../../physics/collision-groups';
import { createRayHit, type PhysicsWorld } from '../../physics/physics-world';
import { RaycastVehicle } from '../../vehicles/sim/raycast-vehicle';
import type { VehicleManager } from '../../vehicles/vehicle-manager';

/** What the audit reads. */
export interface AuditedWorld {
  physics: PhysicsWorld;
  npcs: NpcManager;
  manager: VehicleManager;
  player?: PlayerCharacter | null;
  playerView?: CharacterView | null;
}

/** Rules of docs/TESTING_AND_QUALITY_ASSURANCE_PLAN.md section 6 that one look at the world can check. */
export type AuditRule = 'INV-1' | 'INV-9' | 'INV-10' | 'INV-14';

export interface AuditFinding {
  readonly rule: AuditRule;
  /** Whom or what it is about: "person 12", "vehicle 3", "player", "world". */
  readonly who: string;
  /** By how much the rule is broken (m, rad/s or a count). */
  readonly amount: number;
  readonly text: string;
}

export const AUDIT = {
  /** Overlap allowed between a person and the ground or a solid object (m). */
  overlap: 0.05,
  /** Air allowed under someone who lies still (m). */
  gap: 0.1,
  /** Wheel speed allowed on a vehicle that stands still (rad/s), and what counts as standing (m/s). */
  wheelSpeed: 0.05,
  standing: 0.1,
  awakeBodies: 150,
} as const;

/** From the hip joint of someone lying to the skin below. */
const HIP_RADIUS = 0.1;
/** From the joints below to the skin, for the question whether anything carries a body. */
const LIMB_RADIUS = 0.17;
const SUPPORTED_BY: readonly BoneName[] = ['hips', 'chest', 'head', 'lowerLegL', 'lowerLegR'];
/** How far up the ground is searched for above someone who may be under it (m). */
const SEARCH_UP = 1.5;

const SOLID = interactionGroups(0xffff, Group.WORLD | Group.PROP | Group.VEHICLE);
const CARRIES = interactionGroups(
  0xffff,
  Group.WORLD | Group.PROP | Group.VEHICLE | Group.DEBRIS | Group.SEABED,
);
const GROUND = interactionGroups(0xffff, Group.WORLD);

const point = new THREE.Vector3();
const hit = createRayHit();

/**
 * Checks the rules that must hold at every moment: nobody is under the ground or inside something,
 * nobody hangs in the air, no wheel turns on a vehicle that stands, all numbers are finite. Returns
 * what is wrong, an empty list if nothing is. It only reads, so it can run in a test, in the browser
 * and beside a game in progress.
 */
export function auditWorld(world: AuditedWorld): AuditFinding[] {
  const out: AuditFinding[] = [];
  for (const npc of world.npcs.npcs) {
    if (npc.seat || !npc.view.root.parent) continue;
    const s = npc.state;
    const still = s === 'down' || s === 'dead';
    // Falling and getting up are movements between two states that are checked.
    if (s === 'ragdoll' || s === 'dying' || s === 'getUp') continue;
    auditPerson(world.physics, `person ${npc.entity}`, npc.view, still ? null : npc.motor.position, out);
  }
  const { player, playerView } = world;
  if (player && playerView && !player.seated && !player.placing && !player.ragdoll) {
    const still = player.downState === 'down';
    if (player.downState === 'none' || still)
      auditPerson(world.physics, 'player', playerView, still ? null : player.motor.position, out);
  }
  auditVehicles(world.manager, out);
  auditNumbers(world.physics, out);
  return out;
}

/** `feet`: where they stand, or null for someone lying still. */
function auditPerson(
  physics: PhysicsWorld,
  who: string,
  view: CharacterView,
  feet: { x: number; y: number; z: number } | null,
  out: AuditFinding[],
): void {
  if (feet) {
    const hips = 0.95;
    let deep = depthAt(physics, feet.x, feet.y + hips, feet.z);
    if (deep > 0) deep += hips;
    else if (physics.castRay(feet.x, feet.y + hips, feet.z, 0, -1, 0, hips, hit, SOLID))
      deep = hit.y - feet.y;
    if (deep > AUDIT.overlap)
      out.push({ rule: 'INV-9', who, amount: deep, text: `${who} stands ${deep.toFixed(2)} m too deep` });
    return;
  }
  view.root.updateMatrixWorld(true);
  boneAt(view, 'hips');
  const deep = depthAt(physics, point.x, point.y, point.z) + HIP_RADIUS;
  if (deep > HIP_RADIUS + 1e-6 && deep > AUDIT.overlap)
    out.push({ rule: 'INV-9', who, amount: deep, text: `${who} lies ${deep.toFixed(2)} m too deep` });
  let gap = Infinity;
  for (const bone of SUPPORTED_BY) {
    boneAt(view, bone);
    if (physics.castRay(point.x, point.y + 0.05, point.z, 0, -1, 0, 50, hit, CARRIES))
      gap = Math.min(gap, point.y - hit.y - LIMB_RADIUS);
  }
  if (gap > AUDIT.gap)
    out.push({ rule: 'INV-10', who, amount: gap, text: `${who} hangs ${gap.toFixed(2)} m above the ground` });
}

function boneAt(view: CharacterView, bone: BoneName): void {
  view.rig.bones[BONE_INDEX[bone]].getWorldPosition(point);
}

/** How deep a point is inside something solid or below the ground (m), 0 if it is free. */
export function depthAt(physics: PhysicsWorld, x: number, y: number, z: number): number {
  const { rapier, world } = physics;
  const p = { x, y, z };
  let deepest = 0;
  world.intersectionsWithPoint(
    p,
    (collider: Collider) => {
      if (collider.shape.type === rapier.ShapeType.TriMesh) return true;
      const surface = collider.projectPoint(p, false);
      if (surface?.isInside) {
        const q = surface.point;
        deepest = Math.max(deepest, Math.hypot(q.x - x, q.y - y, q.z - z));
      }
      return true;
    },
    undefined,
    SOLID,
  );
  // A mesh has no inside: someone is below the ground if its surface is close above them.
  if (physics.castRay(x, y, z, 0, 1, 0, SEARCH_UP, hit, GROUND)) {
    if (hit.collider?.shape.type === rapier.ShapeType.TriMesh) deepest = Math.max(deepest, hit.distance);
  }
  return deepest;
}

function auditVehicles(manager: VehicleManager, out: AuditFinding[]): void {
  for (const v of manager.vehicles) {
    const { sim } = v;
    if (!(sim instanceof RaycastVehicle) || sim.kinematic || v.attitude !== 'wheels') continue;
    if (sim.speed > AUDIT.standing || sim.controls.throttle > 0) continue;
    for (const wheel of sim.wheels) {
      if (wheel.detached || !wheel.grounded || Math.abs(wheel.omega) <= AUDIT.wheelSpeed) continue;
      const who = `vehicle ${v.id}`;
      const amount = Math.abs(wheel.omega);
      out.push({
        rule: 'INV-1',
        who,
        amount,
        text: `${who} stands, a wheel turns at ${amount.toFixed(2)} rad/s`,
      });
      break;
    }
  }
}

function auditNumbers(physics: PhysicsWorld, out: AuditFinding[]): void {
  let broken = 0;
  let awake = 0;
  physics.world.bodies.forEach((body) => {
    const p = body.translation();
    const v = body.linvel();
    if (!Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z)) broken++;
    if (body.isDynamic() && !body.isSleeping()) awake++;
  });
  if (broken > 0)
    out.push({
      rule: 'INV-14',
      who: 'world',
      amount: broken,
      text: `${broken} bodies without a finite place`,
    });
  if (awake > AUDIT.awakeBodies)
    out.push({ rule: 'INV-14', who: 'world', amount: awake, text: `${awake} bodies awake at once` });
}
