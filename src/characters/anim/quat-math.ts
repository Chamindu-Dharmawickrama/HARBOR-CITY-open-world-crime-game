/**
 * Small tuple vector / quaternion maths for load-time pose synthesis (gaits, stances). Not for
 * per-frame code: every call allocates.
 */
export type V3 = [number, number, number];
export type Q = [number, number, number, number];

export const DEG = Math.PI / 180;

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3): number => Math.sqrt(dot(a, a));
export const norm = (a: V3): V3 => scale(a, 1 / (len(a) || 1));

/** Intrinsic XYZ Euler (degrees) to quaternion — the order the clip sampler composes. */
export function qEuler(xDeg: number, yDeg: number, zDeg: number): Q {
  const x = xDeg * DEG;
  const y = yDeg * DEG;
  const z = zDeg * DEG;
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

export function qMul(a: Q, b: Q): Q {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export const qInv = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];

export function qRotate(q: Q, v: V3): V3 {
  const p = qMul(qMul(q, [v[0], v[1], v[2], 0]), qInv(q));
  return [p[0], p[1], p[2]];
}

/** Quaternion of the rotation whose matrix columns are the axes x, y, z (orthonormal). */
export function qFromAxes(x: V3, y: V3, z: V3): Q {
  const m11 = x[0];
  const m21 = x[1];
  const m31 = x[2];
  const m12 = y[0];
  const m22 = y[1];
  const m32 = y[2];
  const m13 = z[0];
  const m23 = z[1];
  const m33 = z[2];
  const trace = m11 + m22 + m33;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  }
  if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  }
  if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
  return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
}

/** XYZ Euler angles (degrees) of a quaternion. */
export function eulerDeg(q: Q): V3 {
  const [x, y, z, w] = q;
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - w * z);
  const m13 = 2 * (x * z + w * y);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - w * x);
  const m32 = 2 * (y * z + w * x);
  const m33 = 1 - 2 * (x * x + y * y);
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  if (Math.abs(m13) < 0.9999999) return [Math.atan2(-m23, m33) / DEG, ey / DEG, Math.atan2(-m12, m11) / DEG];
  return [Math.atan2(m32, m22) / DEG, ey / DEG, 0];
}

export const smooth = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

export const wrap = (t: number): number => ((t % 1) + 1) % 1;

/**
 * Two-bone limb IK in model space: upper and lower bone world rotations that put the end joint
 * at `ankle` (clamped to reach) from the root joint `hip`, the middle joint (knee, elbow) pushed
 * toward `pole`. Bone frames: −Y along the bone, X the hinge axis — a knee bends the shin back
 * about +X, an elbow bends the forearm forward (`hinge` = −1 keeps X pointing to the left).
 */
export function solveLegWorld(
  hip: V3,
  ankle: V3,
  thighLength: number,
  shinLength: number,
  pole: V3,
  fallbackLateral: V3,
  hinge: 1 | -1 = 1,
): { thigh: Q; shin: Q; ankle: V3 } {
  const L1 = thighLength;
  const L2 = shinLength;
  const toA = sub(ankle, hip);
  const d = Math.max(Math.abs(L1 - L2) + 1e-3, Math.min(L1 + L2 - 1e-5, len(toA)));
  const dir = norm(toA);
  const A = add(hip, scale(dir, d));
  const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const perp = norm(sub(pole, scale(dir, dot(pole, dir))));
  const K = add(add(hip, scale(dir, a)), scale(perp, h));
  const thighDown = norm(sub(K, hip));
  const shinDown = norm(sub(A, K));
  let lateral = scale(cross(thighDown, shinDown), hinge);
  if (len(lateral) < 1e-4) lateral = fallbackLateral;
  lateral = norm(lateral);
  const axes = (down: V3): Q => {
    const yAxis = scale(down, -1);
    const zAxis = norm(cross(lateral, yAxis));
    const xAxis = cross(yAxis, zAxis);
    return qFromAxes(xAxis, yAxis, zAxis);
  };
  return { thigh: axes(thighDown), shin: axes(shinDown), ankle: A };
}
