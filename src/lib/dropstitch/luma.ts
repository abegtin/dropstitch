export function lumaFromImageData(data: ImageData): Uint8Array {
  const out = new Uint8Array(data.width * data.height);
  const d = data.data;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    out[p] = (0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) | 0;
  }
  return out;
}

const downsample2xCache = new WeakMap<
  Uint8Array,
  { data: Uint8Array; width: number; height: number }
>();

/**
 * 2×2 box-average downsampler (e.g. 160×90 → 80×45) at near-zero CPU cost.
 * Keeps fast-motion MAD in the linear non-saturated regime (catches skips missed at full scale)
 * and smooths out high-frequency film/Topaz grain when scanning for duplicate freezes.
 * Cached per immutable Uint8Array buffer via WeakMap.
 */
export function downsampleLuma2x(
  luma: Uint8Array,
  width: number,
  height: number,
): { data: Uint8Array; width: number; height: number } {
  const cw = Math.max(2, width >> 1);
  const ch = Math.max(2, height >> 1);
  const hit = downsample2xCache.get(luma);
  if (hit && hit.width === cw && hit.height === ch) return hit;
  const out = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const r0 = (y * 2) * width;
    const r1 = Math.min(height - 1, y * 2 + 1) * width;
    const dst = y * cw;
    for (let x = 0; x < cw; x++) {
      const x0 = x * 2;
      const x1 = Math.min(width - 1, x0 + 1);
      out[dst + x] =
        ((luma[r0 + x0]! + luma[r0 + x1]! + luma[r1 + x0]! + luma[r1 + x1]! + 2) >> 2) & 0xff;
    }
  }
  const res = { data: out, width: cw, height: ch };
  downsample2xCache.set(luma, res);
  return res;
}

/**
 * Fraction of flat pixels (|gx| + |gy| <= 1, stride 2).
 * High (>= 0.55) on flat-shaded / drawn anime & vector graphics (protects 2s/3s animation).
 */
export function computeFlatness(luma: Uint8Array, width: number, height: number): number {
  if (width < 4 || height < 4) return 0;
  let flat = 0;
  let total = 0;
  for (let y = 1; y < height - 1; y += 2) {
    const row = y * width;
    const down = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 2) {
      const c = luma[row + x]!;
      const gx = Math.abs(luma[row + x + 1]! - c);
      const gy = Math.abs(luma[down + x]! - c);
      if (gx + gy <= 1) flat++;
      total++;
    }
  }
  return total ? flat / total : 0;
}

/**
 * Ratio |mean(b - a)| / mean(|b - a|) in [0, 1].
 * In a true exposure fade or camera flash every pixel shifts in one direction (~0.5–1.0);
 * in real motion pixels shift both ways and cancel (~0.02–0.34).
 */
export function pairFadeRatio(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let signed = 0;
  let abs = 0;
  for (let i = 0; i < n; i++) {
    const d = b[i]! - a[i]!;
    signed += d;
    abs += d < 0 ? -d : d;
  }
  if (abs < 1e-4) return 0;
  return Math.abs(signed) / abs;
}

function inferLumaWidthFast(len: number): number {
  if (len % 160 === 0) return 160;
  if (len % 96 === 0) return 96;
  return Math.max(2, Math.round(Math.sqrt(len)));
}

/**
 * 2-level coarse-to-fine SSD pyramid block-matching displacement (p75 across textured blocks),
 * returned in analysis-luma pixels (e.g. 160×90).
 *
 * Level 1 searches ±10 px on 2×-downsampled luma (80×45 → ±20 px at 160×90 ≈ ±240 px at 1080p)
 * so fast-motion double/triple drops never saturate or hit a small search-radius ceiling.
 * Level 2 refines ±2 px on full analysis luma with parabolic subpixel interpolation for
 * slow-motion accuracy down to ~0.1 px.
 */
const flowPyramidCache = new WeakMap<Uint8Array, WeakMap<Uint8Array, number>>();

export function pairFlowPyramidP75(
  a: Uint8Array,
  b: Uint8Array,
  width = inferLumaWidthFast(a.length),
): number {
  let inner = flowPyramidCache.get(a);
  const hit = inner?.get(b);
  if (hit !== undefined) return hit;

  const height = Math.max(1, Math.floor(a.length / width));
  if (width < 40 || height < 24) return 0;

  const ca = downsampleLuma2x(a, width, height);
  const cb = downsampleLuma2x(b, width, height);
  const cw = ca.width;
  const ch = ca.height;

  const rC = Math.min(10, Math.max(3, Math.floor((Math.min(cw, ch) - 10) / 2)));
  const bsC = 7;
  const bsF = 14;
  const rF = 2;
  if (cw < bsC + 2 * rC + 2 || ch < bsC + 2 * rC + 2) return 0;

  const mags: number[] = [];
  const stepY = Math.max(4, Math.floor((ch - bsC - 2 * rC - 2) / 4));
  const stepX = Math.max(6, Math.floor((cw - bsC - 2 * rC - 2) / 6));
  const gs = 2 * rF + 1;
  const grid = new Float32Array(gs * gs);

  for (let cy = rC + 1; cy <= ch - rC - bsC - 1; cy += stepY) {
    for (let cx = rC + 1; cx <= cw - rC - bsC - 1; cx += stepX) {
      const fx = cx * 2;
      const fy = cy * 2;
      if (fx + bsF > width || fy + bsF > height) continue;

      let mean = 0;
      let sq = 0;
      const cnt = bsF * bsF;
      for (let py = 0; py < bsF; py++) {
        const row = (fy + py) * width + fx;
        for (let px = 0; px < bsF; px++) {
          const v = a[row + px]!;
          mean += v;
          sq += v * v;
        }
      }
      mean /= cnt;
      if (sq / cnt - mean * mean < 20) continue;

      let bestC = Infinity;
      let cdx = 0;
      let cdy = 0;
      for (let dy = -rC; dy <= rC; dy++) {
        for (let dx = -rC; dx <= rC; dx++) {
          let sum = 0;
          for (let py = 0; py < bsC; py++) {
            const ra = (cy + py) * cw + cx;
            const rb = (cy + dy + py) * cw + cx + dx;
            for (let px = 0; px < bsC; px++) {
              const d = ca.data[ra + px]! - cb.data[rb + px]!;
              sum += d * d;
            }
          }
          if (sum < bestC) {
            bestC = sum;
            cdx = dx;
            cdy = dy;
          }
        }
      }

      const baseDx = cdx * 2;
      const baseDy = cdy * 2;
      let bestF = Infinity;
      let bix = rF;
      let biy = rF;

      for (let iy = 0; iy < gs; iy++) {
        const dy = baseDy + (iy - rF);
        for (let ix = 0; ix < gs; ix++) {
          const dx = baseDx + (ix - rF);
          if (fx + dx < 0 || fy + dy < 0 || fx + dx + bsF > width || fy + dy + bsF > height) {
            grid[iy * gs + ix] = 1e12;
            continue;
          }
          let sum = 0;
          for (let py = 0; py < bsF; py += 2) {
            const ra = (fy + py) * width + fx;
            const rb = (fy + dy + py) * width + fx + dx;
            for (let px = 0; px < bsF; px += 2) {
              const d = a[ra + px]! - b[rb + px]!;
              sum += d * d;
            }
          }
          grid[iy * gs + ix] = sum;
          if (sum < bestF) {
            bestF = sum;
            bix = ix;
            biy = iy;
          }
        }
      }

      let sx = baseDx + (bix - rF);
      let sy = baseDy + (biy - rF);
      if (bix > 0 && bix < gs - 1) {
        const l = grid[biy * gs + bix - 1]!;
        const rr = grid[biy * gs + bix + 1]!;
        const den = 2 * (l - 2 * bestF + rr);
        if (den > 1e-6) sx += Math.max(-0.5, Math.min(0.5, (l - rr) / den));
      }
      if (biy > 0 && biy < gs - 1) {
        const u = grid[(biy - 1) * gs + bix]!;
        const d = grid[(biy + 1) * gs + bix]!;
        const den = 2 * (u - 2 * bestF + d);
        if (den > 1e-6) sy += Math.max(-0.5, Math.min(0.5, (u - d) / den));
      }
      mags.push(Math.hypot(sx, sy));
    }
  }

  if (!mags.length) {
    if (!inner) {
      inner = new WeakMap();
      flowPyramidCache.set(a, inner);
    }
    inner.set(b, 0);
    return 0;
  }
  mags.sort((x, y) => x - y);
  const res = mags[Math.min(mags.length - 1, Math.floor(mags.length * 0.75))]!;
  if (!inner) {
    inner = new WeakMap();
    flowPyramidCache.set(a, inner);
  }
  inner.set(b, res);
  return res;
}
