import type * as THREE from 'three';

/**
 * Makes `skeleton.update()` (bone matrices, then a bone-texture upload) a no-op while no bone's
 * world matrix has changed since the last real update. three calls it once per frame for every
 * skinned mesh in view; a parked car or a body lying still keeps its bone texture instead. A
 * moving skeleton differs in its first bone's first elements, so the check costs almost nothing.
 */
export function skipUnchangedBones(skeleton: THREE.Skeleton): void {
  const bones = skeleton.bones;
  const last = new Float64Array(bones.length * 16);
  const update = skeleton.update.bind(skeleton);
  let primed = false;
  skeleton.update = (): void => {
    if (primed && bonesUnchanged(bones, last)) return;
    for (let b = 0; b < bones.length; b++) last.set(bones[b].matrixWorld.elements, b * 16);
    primed = true;
    update();
  };
}

function bonesUnchanged(bones: readonly THREE.Bone[], last: Float64Array): boolean {
  for (let b = 0; b < bones.length; b++) {
    const e = bones[b].matrixWorld.elements;
    const o = b * 16;
    // Translation first: it is what changes when a whole character or car moves.
    if (e[12] !== last[o + 12] || e[13] !== last[o + 13] || e[14] !== last[o + 14]) return false;
    for (let i = 0; i < 12; i++) if (e[i] !== last[o + i]) return false;
  }
  return true;
}
