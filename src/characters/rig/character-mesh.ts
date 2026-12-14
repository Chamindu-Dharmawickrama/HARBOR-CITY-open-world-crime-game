import * as THREE from 'three';
import { createCharacterMaterial as createMaterial } from '../../rendering/materials/character-material';
import { skipUnchangedBones } from '../../rendering/lazy-skeleton';
import type { CharacterAppearance } from './appearance';
import { buildBodyGeometry } from './body/build-body';
import { BONE_INDEX, BONE_PARENT, BONES, restOffsets } from './skeleton-def';

export interface CharacterRig {
  /** Near (detailed) mesh; it carries the bones. */
  readonly mesh: THREE.SkinnedMesh;
  /** Far mesh (about a quarter of the vertices), same skeleton; hidden while `mesh` shows. */
  readonly far: THREE.SkinnedMesh;
  /** Bones in skeleton-def order (index = BONE_INDEX). */
  readonly bones: readonly THREE.Bone[];
  /** Rest-pose local positions per bone (scaled to the body). */
  readonly rest: readonly THREE.Vector3[];
  /** The look the meshes are built from. */
  appearance: CharacterAppearance;
  /** Whether `mesh` has its geometry yet (a lazy build leaves it empty until `buildNearDetail`). */
  nearBuilt: boolean;
}

export interface BuildCharacterOptions {
  /**
   * Builds only the far mesh now (about a fifth of the cost) and leaves the near one empty and
   * hidden until `buildNearDetail`: crowds spawn out of view, most never come close.
   */
  lazyNear?: boolean;
}

/**
 * Builds one skinned character: a rest skeleton scaled to the body and two procedural meshes
 * (near / far detail) bound to it. Each mesh is one draw call: an anatomical body with clothes,
 * a sculpted head with eyes, brows and hair, smooth skin weights across every joint, vertex
 * colours, surface attributes and baked ambient occlusion (see body/).
 */
export function buildCharacter(
  appearance: CharacterAppearance,
  material: THREE.Material,
  options: BuildCharacterOptions = {},
): CharacterRig {
  const lazy = options.lazyNear ?? false;
  const offsets = restOffsets(appearance.body);
  const bones = BONES.map((name) => {
    const bone = new THREE.Bone();
    bone.name = name;
    const [x, y, z] = offsets[name];
    bone.position.set(x, y, z);
    return bone;
  });
  for (const name of BONES) {
    const parent = BONE_PARENT[name];
    if (parent) bones[BONE_INDEX[parent]].add(bones[BONE_INDEX[name]]);
  }
  const mesh = new THREE.SkinnedMesh(
    lazy ? new THREE.BufferGeometry() : buildBodyGeometry(appearance, 0),
    material,
  );
  mesh.name = 'character';
  mesh.add(bones[0]);
  // Bones are never drawn: hidden, three's render and shadow passes skip the whole subtree (their
  // world matrices are still updated, so skinning and hitboxes are unaffected).
  bones[0].visible = false;
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);
  skipUnchangedBones(mesh.skeleton);
  const far = new THREE.SkinnedMesh(buildBodyGeometry(appearance, 1), material);
  far.name = 'character:far';
  far.bind(skeleton, mesh.bindMatrix);
  far.visible = lazy;
  mesh.visible = !lazy;
  for (const m of [mesh, far]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  return { mesh, far, bones, rest: bones.map((b) => b.position.clone()), appearance, nearBuilt: !lazy };
}

/** Builds the near mesh of a lazily built character (no-op once built). */
export function buildNearDetail(rig: CharacterRig): void {
  if (rig.nearBuilt) return;
  const old = rig.mesh.geometry;
  rig.mesh.geometry = buildBodyGeometry(rig.appearance, 0);
  old.dispose();
  rig.nearBuilt = true;
}

/** Frees a removed character's GPU resources (geometries and the bone texture; the material is shared). */
export function disposeCharacter(rig: CharacterRig): void {
  rig.mesh.geometry.dispose();
  rig.far.geometry.dispose();
  rig.mesh.skeleton.dispose();
}

/**
 * Changes a built character's look in place (outfits): the new geometries replace the old ones.
 * The body must stay the same (same skeleton and bind pose).
 */
export function restyleCharacter(rig: CharacterRig, appearance: CharacterAppearance): void {
  rig.appearance = appearance;
  for (const [mesh, detail] of [
    [rig.mesh, 0],
    [rig.far, 1],
  ] as const) {
    if (detail === 0 && !rig.nearBuilt) continue;
    const old = mesh.geometry;
    mesh.geometry = buildBodyGeometry(appearance, detail);
    old.dispose();
  }
}

/** Shared material for every character (vertex attributes carry the look). */
export function createCharacterMaterial(): THREE.MeshStandardMaterial {
  return createMaterial();
}
