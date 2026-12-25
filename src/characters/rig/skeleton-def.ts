/**
 * Humanoid skeleton shared by every character. Rest pose is an "I-pose": spine up, arms and legs
 * straight down (palms facing the thighs), facing +Z (the character's left is +X). Rotation
 * conventions used by clips:
 * - X on limbs pointing down: positive swings the limb BACK, negative swings it FORWARD.
 * - X on the spine/neck/head (pointing up): positive leans FORWARD.
 * - X on the feet: positive points the toes down; on the toes: negative bends them up.
 * - Z on the left arm: positive raises it out to the side; on the right arm, negative does.
 *   Z on a clavicle (left; right mirrored): positive shrugs the shoulder up.
 * - Y: twist (positive turns the character's front toward its left, i.e. counter-clockwise).
 */
export const BONES = [
  'root',
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'clavicleL',
  'upperArmL',
  'lowerArmL',
  'handL',
  'clavicleR',
  'upperArmR',
  'lowerArmR',
  'handR',
  'upperLegL',
  'lowerLegL',
  'footL',
  'toesL',
  'upperLegR',
  'lowerLegR',
  'footR',
  'toesR',
] as const;

export type BoneName = (typeof BONES)[number];
export const BONE_COUNT = BONES.length;

export const BONE_INDEX: Readonly<Record<BoneName, number>> = Object.fromEntries(
  BONES.map((b, i) => [b, i]),
) as Record<BoneName, number>;

export const BONE_PARENT: Readonly<Record<BoneName, BoneName | null>> = {
  root: null,
  hips: 'root',
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  clavicleL: 'chest',
  upperArmL: 'clavicleL',
  lowerArmL: 'upperArmL',
  handL: 'lowerArmL',
  clavicleR: 'chest',
  upperArmR: 'clavicleR',
  lowerArmR: 'upperArmR',
  handR: 'lowerArmR',
  upperLegL: 'hips',
  lowerLegL: 'upperLegL',
  footL: 'lowerLegL',
  toesL: 'footL',
  upperLegR: 'hips',
  lowerLegR: 'upperLegR',
  footR: 'lowerLegR',
  toesR: 'footR',
};

/** Bones driven by the upper-body (aim/punch) layer. */
export const UPPER_BODY_BONES: readonly BoneName[] = [
  'spine',
  'chest',
  'neck',
  'head',
  'clavicleL',
  'upperArmL',
  'lowerArmL',
  'handL',
  'clavicleR',
  'upperArmR',
  'lowerArmR',
  'handR',
];

export interface BodyParams {
  /** Standing height in metres (≈1.55–1.98). */
  height: number;
  /** Girth multiplier (≈0.85–1.3). */
  build: number;
  /**
   * Body form 0 (masculine: broader shoulders, narrow hips) … 1 (feminine: narrower shoulders,
   * wider hips, bust). Absent = 0.
   */
  form?: number;
}

export const DEFAULT_BODY: BodyParams = { height: 1.8, build: 1 };

/** Reference proportions for a 1.8 m figure (local offsets from each bone's parent). */
const REFERENCE: Readonly<Record<BoneName, readonly [number, number, number]>> = {
  root: [0, 0, 0],
  // Hip joint at 0.94 (0.52 × height), crotch ~0.82: real leg proportions.
  hips: [0, 0.99, 0],
  spine: [0, 0.08, 0],
  chest: [0, 0.2, 0],
  neck: [0, 0.24, 0],
  head: [0, 0.08, 0],
  // Sternoclavicular joint, then the shoulder joint where the old rig had it (0.19, 0.2 above the chest).
  clavicleL: [0.022, 0.185, 0.018],
  upperArmL: [0.168, 0.015, -0.018],
  lowerArmL: [0, -0.305, 0],
  handL: [0, -0.265, 0],
  clavicleR: [-0.022, 0.185, 0.018],
  upperArmR: [-0.168, 0.015, -0.018],
  lowerArmR: [0, -0.305, 0],
  handR: [0, -0.265, 0],
  upperLegL: [0.095, -0.05, 0],
  lowerLegL: [0, -0.44, 0],
  footL: [0, -0.42, 0],
  // Ball of the foot (metatarsophalangeal joint), just above the sole.
  toesL: [0, -0.06, 0.128],
  upperLegR: [-0.095, -0.05, 0],
  lowerLegR: [0, -0.44, 0],
  footR: [0, -0.42, 0],
  toesR: [0, -0.06, 0.128],
};
/** The pelvis of the reference figure is this high (m). */
export const HIPS_HEIGHT = REFERENCE.hips[1];

export const REFERENCE_HEIGHT = 1.8;

const SHOULDER_BONES = new Set<BoneName>(['clavicleL', 'upperArmL', 'clavicleR', 'upperArmR']);
const HIP_BONES = new Set<BoneName>(['upperLegL', 'upperLegR']);

/** Body form 0..1 (masculine … feminine). */
export function bodyForm(body: BodyParams): number {
  return Math.min(1, Math.max(0, body.form ?? 0));
}

/**
 * Rest offsets scaled to the body: heights scale with `height`, widths with `build` too;
 * a feminine form narrows the shoulders and widens the hips a little.
 */
export function restOffsets(body: BodyParams): Record<BoneName, [number, number, number]> {
  const s = body.height / REFERENCE_HEIGHT;
  const w = s * (0.85 + 0.15 * body.build);
  const f = bodyForm(body);
  const out = {} as Record<BoneName, [number, number, number]>;
  for (const bone of BONES) {
    const [x, y, z] = REFERENCE[bone];
    const wx = SHOULDER_BONES.has(bone) ? w * (1 - 0.075 * f) : HIP_BONES.has(bone) ? w * (1 + 0.04 * f) : w;
    out[bone] = [x * wx, y * s, z * s];
  }
  return out;
}

/** Height of the ankle joint above the sole (for foot placement). */
export function ankleHeight(body: BodyParams): number {
  return 0.08 * (body.height / REFERENCE_HEIGHT);
}
