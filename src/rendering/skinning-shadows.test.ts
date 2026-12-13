import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { skipUnchangedBones } from './lazy-skeleton';
import { assignShadowDepthMaterials, depthMaterialFor, depthVariant, needsOwnDepth } from './shadow-depth';

function rig(): { mesh: THREE.SkinnedMesh; bones: THREE.Bone[]; updates: () => number } {
  const bones = [new THREE.Bone(), new THREE.Bone()];
  bones[0].add(bones[1]);
  bones[1].position.set(0, 1, 0);
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(new Float32Array(count * 4).fill(0.25), 4),
  );
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  let calls = 0;
  const update = mesh.skeleton.update.bind(mesh.skeleton);
  mesh.skeleton.update = (): void => {
    calls++;
    update();
  };
  skipUnchangedBones(mesh.skeleton);
  return { mesh, bones, updates: () => calls };
}

describe('skipUnchangedBones', () => {
  it('updates bone matrices only after a bone moved', () => {
    const { mesh, bones, updates } = rig();
    mesh.updateMatrixWorld(true);
    mesh.skeleton.update();
    mesh.skeleton.update();
    expect(updates()).toBe(1);
    bones[1].rotation.x = 0.4;
    mesh.updateMatrixWorld(true);
    mesh.skeleton.update();
    expect(updates()).toBe(2);
    // Moving the whole mesh moves every bone in world space.
    mesh.position.x = 3;
    mesh.updateMatrixWorld(true);
    mesh.skeleton.update();
    mesh.skeleton.update();
    expect(updates()).toBe(3);
    expect(mesh.skeleton.boneMatrices?.[12 + 16]).toBeCloseTo(3, 5);
  });
});

describe('shadow depth materials', () => {
  it('tells caster variants apart', () => {
    const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 2);
    const { mesh: skinned } = rig();
    expect(depthVariant(plain)).toBe(0);
    expect(depthVariant(skinned)).not.toBe(depthVariant(plain));
    expect(depthVariant(instanced)).not.toBe(depthVariant(plain));
    instanced.setColorAt(0, new THREE.Color(1, 0, 0));
    expect(depthVariant(instanced)).not.toBe(
      depthVariant(new THREE.InstancedMesh(new THREE.BoxGeometry(), plain.material, 1)),
    );
  });

  it('gives casters a shared depth material per variant and leaves special ones to three', () => {
    const scene = new THREE.Scene();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const { mesh: skinned } = rig();
    const cutout = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), alphaTest: 0.5 });
    const leaves = new THREE.Mesh(new THREE.BoxGeometry(), cutout);
    const noShadow = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    for (const m of [a, b, skinned, leaves]) m.castShadow = true;
    scene.add(a, b, skinned, leaves, noShadow);
    expect(needsOwnDepth(cutout)).toBe(true);
    expect(assignShadowDepthMaterials(scene)).toBe(3);
    expect(a.customDepthMaterial).toBe(b.customDepthMaterial);
    expect(a.customDepthMaterial).toBe(depthMaterialFor(0));
    expect(skinned.customDepthMaterial).not.toBe(a.customDepthMaterial);
    expect(leaves.customDepthMaterial).toBeUndefined();
    expect(noShadow.customDepthMaterial).toBeUndefined();
    // Already assigned: a second sweep changes nothing.
    expect(assignShadowDepthMaterials(scene)).toBe(0);
  });
});
