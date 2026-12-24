import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import { bindToBody, bodySkeleton } from './body-skeleton';
import { assignShadowDepthMaterials, depthMaterialFor, depthVariant, needsOwnDepth } from './shadow-depth';

/** Three bones in a row on a box; `free`: the skeleton outside the scene graph, else three's own. */
function rig(free: boolean): { mesh: THREE.SkinnedMesh; bones: THREE.Bone[] } {
  const bones = [new THREE.Bone(), new THREE.Bone(), new THREE.Bone()];
  bones[0].position.set(0.2, 0.9, 0);
  bones[1].position.set(0, 1, 0);
  bones[2].position.set(0.3, 0.4, -0.2);
  bones[0].add(bones[1]);
  bones[1].add(bones[2]);
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const count = geometry.getAttribute('position').count;
  const index = Uint16Array.from({ length: count * 4 }, (_, i) => [0, 1, 2, 0][i % 4]);
  const weight = Float32Array.from({ length: count * 4 }, (_, i) => [0.2, 0.3, 0.5, 0][i % 4]);
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  if (free) bindToBody(mesh, bodySkeleton(bones));
  else {
    mesh.add(bones[0]);
    mesh.bind(new THREE.Skeleton(bones));
  }
  return { mesh, bones };
}

/** Where a corner of the box is drawn, worked out as the vertex shader does it. */
function drawnAt({ mesh }: { mesh: THREE.SkinnedMesh }, corner: number): THREE.Vector3 {
  const { geometry, skeleton } = mesh;
  mesh.updateMatrixWorld(true);
  skeleton.update();
  const at = new THREE.Vector3()
    .fromBufferAttribute(geometry.getAttribute('position'), corner)
    .applyMatrix4(mesh.bindMatrix);
  const sum = new THREE.Vector3();
  for (let i = 0; i < 4; i++) {
    const bone = new THREE.Matrix4().fromArray(
      skeleton.boneMatrices ?? [],
      geometry.getAttribute('skinIndex').getComponent(corner, i) * 16,
    );
    const share = geometry.getAttribute('skinWeight').getComponent(corner, i);
    sum.addScaledVector(at.clone().applyMatrix4(bone), share);
  }
  return sum.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld);
}

describe('a skeleton outside the scene graph', () => {
  it('draws the same as one inside it', () => {
    const [free, usual] = [rig(true), rig(false)];
    const rng = new Rng('bones');
    for (let round = 0; round < 40; round++) {
      // Not every bone moves every time, so that some matrices are kept.
      const moves = [0, 1, 2].filter(() => rng.chance(0.5));
      const turn = new THREE.Quaternion(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1), 1).normalize();
      const size = rng.range(0.5, 1.2);
      const [x, z] = [rng.range(-2, 2), rng.range(-2, 2)];
      for (const { mesh, bones } of [free, usual]) {
        for (const b of moves) {
          bones[b].quaternion.copy(turn);
          bones[b].scale.setScalar(size);
        }
        if (round % 3 === 0) bones[0].position.set(x, 1, z);
        mesh.position.set(x * 9, 0, z * 9);
        mesh.rotation.y = x;
      }
      for (const corner of [0, 9, 23])
        expect(drawnAt(free, corner).distanceTo(drawnAt(usual, corner))).toBeLessThan(1e-5);
    }
  });

  it('sends its bones to the graphics card only for a new pose', () => {
    const { mesh, bones } = rig(true);
    const { skeleton } = mesh;
    skeleton.computeBoneTexture();
    const texture = skeleton.boneTexture as THREE.DataTexture;
    const sent = (change: () => void): number => {
      const before = texture.version;
      change();
      mesh.updateMatrixWorld(true);
      skeleton.update();
      return texture.version - before;
    };
    expect(sent(() => undefined)).toBe(1);
    expect(sent(() => undefined)).toBe(0);
    expect(sent(() => mesh.position.set(5, 0, 5))).toBe(0);
    expect(sent(() => (bones[2].rotation.x = 0.4))).toBe(1);
    expect(sent(() => (bones[2].rotation.x = 0.4))).toBe(0);
  });
});

describe('shadow depth materials', () => {
  it('tells caster variants apart', () => {
    const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 2);
    const { mesh: skinned } = rig(true);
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
    const { mesh: skinned } = rig(true);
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
