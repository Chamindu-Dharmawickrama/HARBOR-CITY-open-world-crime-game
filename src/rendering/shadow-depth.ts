import * as THREE from 'three';

/**
 * Shadow passes draw every caster with one shared depth material. Each switch between a skinned,
 * batched and instanced caster changes that material's variant, so three rebuilds its program
 * parameters (WebGLRenderer.setProgram → getProgram) on almost every shadow draw. Giving each kind
 * of caster a depth material of its own keeps every variant stable. Casters whose material needs
 * its own depth variant (alpha-tested maps, displacement, clipping) are left to three.
 */
const depthByVariant = new Map<number, THREE.MeshDepthMaterial>();

const SKINNED = 1;
const BATCHED = 2;
const BATCHED_COLOR = 4;
const INSTANCED = 8;
const INSTANCED_COLOR = 16;
const INSTANCED_MORPH = 32;

/** Variant bits three's setProgram compares for a depth material on this object. */
export function depthVariant(object: THREE.Object3D): number {
  let key = 0;
  if ((object as THREE.SkinnedMesh).isSkinnedMesh) key |= SKINNED;
  if ((object as THREE.BatchedMesh).isBatchedMesh) {
    key |= BATCHED;
    if ((object as unknown as { _colorsTexture: unknown })._colorsTexture) key |= BATCHED_COLOR;
  }
  const instanced = object as THREE.InstancedMesh;
  if (instanced.isInstancedMesh) {
    key |= INSTANCED;
    if (instanced.instanceColor) key |= INSTANCED_COLOR;
    if (instanced.morphTexture) key |= INSTANCED_MORPH;
  }
  return key;
}

/** Whether three would give this material a depth variant of its own (we must not override it). */
export function needsOwnDepth(material: THREE.Material): boolean {
  const m = material as THREE.MeshStandardMaterial;
  return (
    (material.clipShadows && Array.isArray(material.clippingPlanes) && material.clippingPlanes.length > 0) ||
    (m.displacementMap !== null && m.displacementMap !== undefined && m.displacementScale !== 0) ||
    ((m.alphaMap ?? m.map ?? null) !== null && material.alphaTest > 0) ||
    material.alphaToCoverage
  );
}

/** The shared depth material for a variant (created on first use). */
export function depthMaterialFor(variant: number): THREE.MeshDepthMaterial {
  let material = depthByVariant.get(variant);
  if (!material) {
    material = new THREE.MeshDepthMaterial();
    material.name = `shadowDepth:${variant}`;
    depthByVariant.set(variant, material);
  }
  return material;
}

/**
 * Gives every shadow-casting mesh under `root` without a depth material of its own the shared one
 * for its variant. Cheap enough to run a few times a second (one traversal); returns how many
 * meshes it changed.
 */
export function assignShadowDepthMaterials(root: THREE.Object3D): number {
  let assigned = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.castShadow || mesh.customDepthMaterial !== undefined) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of materials) if (needsOwnDepth(m)) return;
    mesh.customDepthMaterial = depthMaterialFor(depthVariant(mesh));
    assigned++;
  });
  return assigned;
}
