import * as THREE from 'three';

/** An affine matrix: x, y and z axis, then the place. */
const AFFINE = 12;
/** What moves a bone in its parent: place, turn, size. */
const LOCAL = 10;

const IDENTITY = new THREE.Matrix4();
const local = new Float64Array(AFFINE);

/**
 * A skeleton outside the scene graph: the bones hang on each other but on no mesh, so their matrices are
 * relative to the body and stay as they are when it only moves. They are computed when a mesh of the body is
 * about to be drawn, for the bones whose pose has changed and everything that hangs on them; the bone texture is
 * uploaded only then. A car at the kerb, a body lying still and somebody out of view cost next to nothing.
 *
 * `bones` in their rest pose, parents first; from then on turned by their `quaternion` (`rotation` no longer follows
 * it). Bind meshes with `bindToBody`.
 */
export function bodySkeleton(bones: readonly THREE.Bone[]): THREE.Skeleton {
  bones[0].updateMatrixWorld(true);
  // three works out Euler angles whenever a quaternion changes; nobody reads those of a bone.
  for (const bone of bones) bone.quaternion._onChange(ignore);
  const skeleton = new THREE.Skeleton([...bones]);
  const parents = Int16Array.from(bones, (b) => bones.indexOf(b.parent as THREE.Bone));
  const rest = new Float64Array(bones.length * AFFINE);
  skeleton.boneInverses.forEach((m, i) => copyAffine(m.elements, rest, i * AFFINE));
  const pose = new Float64Array(bones.length * LOCAL).fill(NaN);
  const inBody = new Float64Array(bones.length * AFFINE);
  const moved = new Uint8Array(bones.length);

  skeleton.update = (): void => {
    const out = skeleton.boneMatrices;
    if (!out) return;
    let any = false;
    for (let b = 0; b < bones.length; b++) {
      const parent = parents[b];
      const turned = remember(bones[b], pose, b * LOCAL);
      if (!turned && (parent < 0 || moved[parent] === 0)) {
        moved[b] = 0;
        continue;
      }
      moved[b] = 1;
      any = true;
      const at = b * AFFINE;
      compose(pose, b * LOCAL);
      if (parent < 0) inBody.set(local, at);
      else multiply(inBody, parent * AFFINE, local, 0, inBody, at, 3);
      multiply(inBody, at, rest, at, out, b * 16, 4);
    }
    if (any && skeleton.boneTexture) skeleton.boneTexture.needsUpdate = true;
  };
  return skeleton;
}

/** The skeleton moves the mesh in the axes of the mesh, wherever that is in the world. */
export function bindToBody(mesh: THREE.SkinnedMesh, skeleton: THREE.Skeleton): void {
  mesh.bindMode = THREE.DetachedBindMode;
  mesh.bind(skeleton, IDENTITY);
}

const ignore = (): void => undefined;

/** Writes down how the bone sits in its parent. True if that has changed. */
function remember(bone: THREE.Bone, pose: Float64Array, o: number): boolean {
  const { position: p, quaternion: q, scale: s } = bone;
  const { x, y, z, w } = q;
  if (
    pose[o + 3] === x &&
    pose[o + 4] === y &&
    pose[o + 5] === z &&
    pose[o + 6] === w &&
    pose[o] === p.x &&
    pose[o + 1] === p.y &&
    pose[o + 2] === p.z &&
    pose[o + 7] === s.x &&
    pose[o + 8] === s.y &&
    pose[o + 9] === s.z
  )
    return false;
  pose[o] = p.x;
  pose[o + 1] = p.y;
  pose[o + 2] = p.z;
  pose[o + 3] = x;
  pose[o + 4] = y;
  pose[o + 5] = z;
  pose[o + 6] = w;
  pose[o + 7] = s.x;
  pose[o + 8] = s.y;
  pose[o + 9] = s.z;
  return true;
}

/** `local` from a place, a turn and a size. */
function compose(pose: Float64Array, o: number): void {
  const x = pose[o + 3];
  const y = pose[o + 4];
  const z = pose[o + 5];
  const w = pose[o + 6];
  const sx = pose[o + 7];
  const sy = pose[o + 8];
  const sz = pose[o + 9];
  local[0] = (1 - 2 * (y * y + z * z)) * sx;
  local[1] = 2 * (x * y + w * z) * sx;
  local[2] = 2 * (x * z - w * y) * sx;
  local[3] = 2 * (x * y - w * z) * sy;
  local[4] = (1 - 2 * (x * x + z * z)) * sy;
  local[5] = 2 * (y * z + w * x) * sy;
  local[6] = 2 * (x * z + w * y) * sz;
  local[7] = 2 * (y * z - w * x) * sz;
  local[8] = (1 - 2 * (x * x + y * y)) * sz;
  local[9] = pose[o];
  local[10] = pose[o + 1];
  local[11] = pose[o + 2];
}

/** out = a · b. `step`: 3 for another affine matrix, 4 for the columns of a full one. */
function multiply(
  a: Float64Array,
  ao: number,
  b: Float64Array,
  bo: number,
  out: Float64Array | Float32Array,
  oo: number,
  step: 3 | 4,
): void {
  for (let column = 0; column < 4; column++) {
    const x = b[bo + column * 3];
    const y = b[bo + column * 3 + 1];
    const z = b[bo + column * 3 + 2];
    const last = column === 3 ? 1 : 0;
    const o = oo + column * step;
    for (let row = 0; row < 3; row++)
      out[o + row] = a[ao + row] * x + a[ao + 3 + row] * y + a[ao + 6 + row] * z + a[ao + 9 + row] * last;
    if (step === 4) out[o + 3] = last;
  }
}

function copyAffine(m: readonly number[], out: Float64Array, o: number): void {
  for (let column = 0; column < 4; column++)
    for (let row = 0; row < 3; row++) out[o + column * 3 + row] = m[column * 4 + row];
}
