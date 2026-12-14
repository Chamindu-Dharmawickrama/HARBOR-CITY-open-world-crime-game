/**
 * Smooth 1D tables for body cross-sections: rows of [t, c1, c2, …], sorted by t. Values are
 * interpolated with a monotone-ish Catmull-Rom (clamped at the ends).
 */
export type ProfileRow = readonly number[];

export class Profile {
  constructor(private readonly rows: readonly ProfileRow[]) {
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][0] <= rows[i - 1][0]) throw new Error('Profile rows must increase in t');
    }
  }

  get start(): number {
    return this.rows[0][0];
  }

  get end(): number {
    return this.rows[this.rows.length - 1][0];
  }

  /** Column `c` (1-based, column 0 is t) at parameter t. */
  at(t: number, c: number): number {
    const rows = this.rows;
    const n = rows.length;
    if (t <= rows[0][0]) return rows[0][c];
    if (t >= rows[n - 1][0]) return rows[n - 1][c];
    let i = 0;
    while (i + 1 < n && rows[i + 1][0] < t) i++;
    const r1 = rows[i];
    const r2 = rows[i + 1];
    const r0 = rows[Math.max(0, i - 1)];
    const r3 = rows[Math.min(n - 1, i + 2)];
    const u = (t - r1[0]) / (r2[0] - r1[0]);
    const p1 = r1[c];
    const p2 = r2[c];
    // Tangents scaled to the segment length (non-uniform Catmull-Rom); clamp overshoot.
    const m1 = r2[0] > r0[0] ? ((p2 - r0[c]) / (r2[0] - r0[0])) * (r2[0] - r1[0]) : p2 - p1;
    const m2 = r3[0] > r1[0] ? ((r3[c] - p1) / (r3[0] - r1[0])) * (r2[0] - r1[0]) : p2 - p1;
    const u2 = u * u;
    const u3 = u2 * u;
    const v = (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
    const lo = Math.min(p1, p2);
    const hi = Math.max(p1, p2);
    const span = hi - lo;
    return Math.min(hi + span * 0.15, Math.max(lo - span * 0.15, v));
  }
}

/** Blends two profiles' column c by w (0 = a, 1 = b). */
export function mixProfiles(a: Profile, b: Profile, w: number, t: number, c: number): number {
  if (w <= 0) return a.at(t, c);
  if (w >= 1) return b.at(t, c);
  return a.at(t, c) * (1 - w) + b.at(t, c) * w;
}

/** Superellipse coordinate: sign(s)·|s|^(2/n). */
export function superPow(s: number, n: number): number {
  return Math.sign(s) * Math.abs(s) ** (2 / n);
}

/** Gaussian bump. */
export function bump(x: number, centre: number, width: number): number {
  const d = (x - centre) / width;
  return Math.exp(-d * d);
}

/** Shortest angular distance. */
export function angleDist(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Small deterministic hash 0..1 from three numbers (per-vertex colour noise). */
export function hash3(x: number, y: number, z: number): number {
  let h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  h -= Math.floor(h);
  return h;
}
