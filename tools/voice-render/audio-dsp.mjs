/**
 * Clip post-processing for rendered speech: silence trim with short fades, ITU-R BS.1770-4
 * integrated loudness (K-weighting, 400 ms blocks, absolute and relative gates), gain to a
 * loudness target under a peak ceiling, and silence padding (the Opus codec's edges).
 */

const dB = (x) => 20 * Math.log10(Math.max(1e-12, x));
const fromDb = (d) => Math.pow(10, d / 20);

/** Cuts leading and trailing silence (10 ms frames below the level) and fades the ends. */
export function trimSilence(x, sampleRate, { thresholdDb = -48, lead = 0.03, tail = 0.09 } = {}) {
  const frame = Math.round(sampleRate * 0.01);
  const threshold = fromDb(thresholdDb);
  let first = -1;
  let last = -1;
  for (let f = 0; f * frame < x.length; f++) {
    let sum = 0;
    const end = Math.min(x.length, (f + 1) * frame);
    for (let i = f * frame; i < end; i++) sum += x[i] * x[i];
    if (Math.sqrt(sum / (end - f * frame)) < threshold) continue;
    if (first < 0) first = f;
    last = f;
  }
  if (first < 0) return new Float32Array(0);
  const start = Math.max(0, first * frame - Math.round(lead * sampleRate));
  const stop = Math.min(x.length, (last + 1) * frame + Math.round(tail * sampleRate));
  const out = x.slice(start, stop);
  const fadeIn = Math.min(out.length, Math.round(0.006 * sampleRate));
  const fadeOut = Math.min(out.length, Math.round(0.025 * sampleRate));
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) out[out.length - 1 - i] *= i / fadeOut;
  return out;
}

/** RBJ biquad from the BS.1770 K-weighting prototype (as pyloudnorm derives it for any rate). */
function biquad(kind, G, Q, fc, fs) {
  const A = Math.pow(10, G / 40);
  const w0 = (2 * Math.PI * fc) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (kind === 'shelf') {
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cos + s);
    b1 = -2 * A * (A - 1 + (A + 1) * cos);
    b2 = A * (A + 1 + (A - 1) * cos - s);
    a0 = A + 1 - (A - 1) * cos + s;
    a1 = 2 * (A - 1 - (A + 1) * cos);
    a2 = A + 1 - (A - 1) * cos - s;
  } else {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function filter(x, [b0, b1, b2, a1, a2]) {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Integrated loudness (LUFS) of a mono clip; clips under 400 ms are measured as one block. */
export function loudness(x, fs) {
  const shelf = biquad('shelf', 3.999843853973347, 0.7071752369554196, 1681.974450955533, fs);
  const high = biquad('high', 0, 0.5003270373238773, 38.13547087602444, fs);
  const k = filter(filter(x, shelf), high);
  const block = Math.round(0.4 * fs);
  const step = Math.round(0.1 * fs);
  const z = [];
  if (k.length < block) {
    let sum = 0;
    for (let i = 0; i < k.length; i++) sum += k[i] * k[i];
    z.push(sum / Math.max(1, k.length));
  } else
    for (let s = 0; s + block <= k.length; s += step) {
      let sum = 0;
      for (let i = s; i < s + block; i++) sum += k[i] * k[i];
      z.push(sum / block);
    }
  const lufs = (ms) => -0.691 + 10 * Math.log10(Math.max(1e-12, ms));
  const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
  const absolute = z.filter((v) => lufs(v) > -70);
  if (absolute.length === 0) return -70;
  const relative = lufs(mean(absolute)) - 10;
  const gated = absolute.filter((v) => lufs(v) > relative);
  return lufs(mean(gated.length > 0 ? gated : absolute));
}

export function peak(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

/**
 * Trim → loudness gain (capped by the peak ceiling) → padding. Returns the samples and what was
 * measured.
 */
export function processClip(raw, fs, { targetLufs, ceilingDb, pad }) {
  const trimmed = trimSilence(raw, fs);
  const measured = loudness(trimmed, fs);
  const p = peak(trimmed);
  const gain = Math.min(fromDb(targetLufs - measured), fromDb(ceilingDb) / Math.max(1e-6, p));
  const padding = Math.round(pad * fs);
  const out = new Float32Array(trimmed.length + 2 * padding);
  for (let i = 0; i < trimmed.length; i++) out[padding + i] = trimmed[i] * gain;
  return {
    samples: out,
    seconds: out.length / fs,
    speechSeconds: trimmed.length / fs,
    sourceLufs: Number(measured.toFixed(2)),
    lufs: Number((measured + dB(gain)).toFixed(2)),
    peakDb: Number(dB(p * gain).toFixed(2)),
    peakLimited: gain < fromDb(targetLufs - measured) - 1e-9,
  };
}
