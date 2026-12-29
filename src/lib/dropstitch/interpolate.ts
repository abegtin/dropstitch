import { colorMatchNeighbors } from "./color";
import type { Quality } from "./types";

function lumaAt(data: Uint8ClampedArray, width: number, x: number, y: number) {
  const i = (y * width + x) * 4;
  return 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
}

function downGray(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Float32Array {
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * (sh / dh)));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x + 0.5) * (sw / dw)));
      out[y * dw + x] = lumaAt(src, sw, sx, sy);
    }
  }
  return out;
}

function sadBlock(
  a: Float32Array,
  b: Float32Array,
  w: number,
  h: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bs: number,
): number {
  let s = 0;
  for (let y = 0; y < bs; y++) {
    const ya = ay + y;
    const yb = by + y;
    if (ya < 0 || yb < 0 || ya >= h || yb >= h) {
      s += 255 * bs;
      continue;
    }
    for (let x = 0; x < bs; x++) {
      const xa = ax + x;
      const xb = bx + x;
      if (xa < 0 || xb < 0 || xa >= w || xb >= w) {
        s += 255;
        continue;
      }
      s += Math.abs(a[ya * w + xa]! - b[yb * w + xb]!);
    }
  }
  return s;
}

function sample(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
): [number, number, number] {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) {
    const cx = Math.max(0, Math.min(w - 1, x));
    const cy = Math.max(0, Math.min(h - 1, y));
    const i = (Math.round(cy) * w + Math.round(cx)) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const r =
    data[i00]! * (1 - tx) * (1 - ty) +
    data[i10]! * tx * (1 - ty) +
    data[i01]! * (1 - tx) * ty +
    data[i11]! * tx * ty;
  const g =
    data[i00 + 1]! * (1 - tx) * (1 - ty) +
    data[i10 + 1]! * tx * (1 - ty) +
    data[i01 + 1]! * (1 - tx) * ty +
    data[i11 + 1]! * tx * ty;
  const b =
    data[i00 + 2]! * (1 - tx) * (1 - ty) +
    data[i10 + 2]! * tx * (1 - ty) +
    data[i01 + 2]! * (1 - tx) * ty +
    data[i11 + 2]! * tx * ty;
  return [r, g, b];
}

function median3(fx: Float32Array, fy: Float32Array, w: number, h: number) {
  const ox = new Float32Array(fx);
  const oy = new Float32Array(fy);
  const xs = new Array<number>(9);
  const ys = new Array<number>(9);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = (y + dy) * w + (x + dx);
          xs[k] = ox[i]!;
          ys[k] = oy[i]!;
          k++;
        }
      }
      xs.sort((a, b) => a - b);
      ys.sort((a, b) => a - b);
      const i = y * w + x;
      fx[i] = xs[4]!;
      fy[i] = ys[4]!;
    }
  }
}

function readPred(
  predX: Float32Array | undefined,
  predY: Float32Array | undefined,
  predW: number,
  predH: number,
  x: number,
  y: number,
  w: number,
  h: number,
): [number, number] {
  if (!predX || !predY || predW < 1) return [0, 0];
  const sx = Math.min(predW - 1, Math.round((x / Math.max(1, w - 1)) * (predW - 1)));
  const sy = Math.min(predH - 1, Math.round((y / Math.max(1, h - 1)) * (predH - 1)));
  const scale = w / predW;
  return [Math.round(predX[sy * predW + sx]! * scale), Math.round(predY[sy * predW + sx]! * scale)];
}

function estimateFlow(
  src: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  block: number,
  step: number,
  search: number,
  predX?: Float32Array,
  predY?: Float32Array,
  predW = 0,
  predH = 0,
): { fx: Float32Array; fy: Float32Array } {
  const fx = new Float32Array(w * h);
  const fy = new Float32Array(w * h);
  for (let by = 0; by < h; by += step) {
    for (let bx = 0; bx < w; bx += step) {
      const [px, py] = readPred(predX, predY, predW, predH, bx, by, w, h);
      let best = Infinity;
      let bdx = px;
      let bdy = py;
      for (let dy = py - search; dy <= py + search; dy++) {
        for (let dx = px - search; dx <= px + search; dx++) {
          const err = sadBlock(src, dst, w, h, bx, by, bx + dx, by + dy, block);
          if (err < best) {
            best = err;
            bdx = dx;
            bdy = dy;
          }
        }
      }
      const y1 = Math.min(h, by + step);
      const x1 = Math.min(w, bx + step);
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          fx[y * w + x] = bdx;
          fy[y * w + x] = bdy;
        }
      }
    }
  }
  median3(fx, fy, w, h);
  return { fx, fy };
}

function sampleGray(g: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) {
    const cx = Math.max(0, Math.min(w - 1, x));
    const cy = Math.max(0, Math.min(h - 1, y));
    return g[Math.round(cy) * w + Math.round(cx)]!;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  return (
    g[y0 * w + x0]! * (1 - tx) * (1 - ty) +
    g[y0 * w + x1]! * tx * (1 - ty) +
    g[y1 * w + x0]! * (1 - tx) * ty +
    g[y1 * w + x1]! * tx * ty
  );
}

function blurGray(g: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(g);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) s += g[(y + dy) * w + (x + dx)]!;
      }
      out[y * w + x] = s / 9;
    }
  }
  return out;
}

function upsampleFlow(
  fx: Float32Array,
  fy: Float32Array,
  fw: number,
  fh: number,
  nw: number,
  nh: number,
): { fx: Float32Array; fy: Float32Array } {
  const ox = new Float32Array(nw * nh);
  const oy = new Float32Array(nw * nh);
  const sx = nw / fw;
  const sy = nh / fh;
  for (let y = 0; y < nh; y++) {
    const py = Math.min(fh - 1, (y / nh) * (fh - 1));
    const y0 = Math.floor(py);
    const y1 = Math.min(fh - 1, y0 + 1);
    const ty = py - y0;
    for (let x = 0; x < nw; x++) {
      const px = Math.min(fw - 1, (x / nw) * (fw - 1));
      const x0 = Math.floor(px);
      const x1 = Math.min(fw - 1, x0 + 1);
      const tx = px - x0;
      const i00 = y0 * fw + x0;
      const i10 = y0 * fw + x1;
      const i01 = y1 * fw + x0;
      const i11 = y1 * fw + x1;
      ox[y * nw + x] =
        (fx[i00]! * (1 - tx) * (1 - ty) +
          fx[i10]! * tx * (1 - ty) +
          fx[i01]! * (1 - tx) * ty +
          fx[i11]! * tx * ty) *
        sx;
      oy[y * nw + x] =
        (fy[i00]! * (1 - tx) * (1 - ty) +
          fy[i10]! * tx * (1 - ty) +
          fy[i01]! * (1 - tx) * ty +
          fy[i11]! * tx * ty) *
        sy;
    }
  }
  return { fx: ox, fy: oy };
}

/** Dense pyramidal Lucas–Kanade. Subpixel, smoother than block-match OF. */
/** DIS-style: coarse block match + inverse-compositional patch search. */
function inverseSearch(
  ga: Float32Array,
  gb: Float32Array,
  w: number,
  h: number,
  fx: Float32Array,
  fy: Float32Array,
) {
  const patch = 6;
  const stride = 3;
  const Ix = new Float32Array(w * h);
  const Iy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      Ix[i] = (ga[i + 1]! - ga[i - 1]!) * 0.5;
      Iy[i] = (ga[i + w]! - ga[i - w]!) * 0.5;
    }
  }
  const nu = new Float32Array(fx);
  const nv = new Float32Array(fy);
  for (let cy = patch; cy < h - patch; cy += stride) {
    for (let cx = patch; cx < w - patch; cx += stride) {
      let a11 = 0,
        a12 = 0,
        a22 = 0;
      for (let wy = -patch; wy <= patch; wy++) {
        for (let wx = -patch; wx <= patch; wx++) {
          const j = (cy + wy) * w + (cx + wx);
          const ix = Ix[j]!;
          const iy = Iy[j]!;
          a11 += ix * ix;
          a12 += ix * iy;
          a22 += iy * iy;
        }
      }
      const det = a11 * a22 - a12 * a12;
      if (det < 80) continue;
      let u = fx[cy * w + cx]!;
      let v = fy[cy * w + cx]!;
      for (let iter = 0; iter < 5; iter++) {
        let b1 = 0,
          b2 = 0;
        for (let wy = -patch; wy <= patch; wy++) {
          for (let wx = -patch; wx <= patch; wx++) {
            const j = (cy + wy) * w + (cx + wx);
            const err = sampleGray(gb, w, h, cx + wx + u, cy + wy + v) - ga[j]!;
            b1 += Ix[j]! * err;
            b2 += Iy[j]! * err;
          }
        }
        const du = (-a22 * b1 + a12 * b2) / det;
        const dv = (a12 * b1 - a11 * b2) / det;
        u += du > 2 ? 2 : du < -2 ? -2 : du;
        v += dv > 2 ? 2 : dv < -2 ? -2 : dv;
      }
      const y0 = Math.max(0, cy - stride);
      const y1 = Math.min(h, cy + stride);
      const x0 = Math.max(0, cx - stride);
      const x1 = Math.min(w, cx + stride);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          nu[y * w + x] = u;
          nv[y * w + x] = v;
        }
      }
    }
  }
  fx.set(nu);
  fy.set(nv);
  median3(fx, fy, w, h);
}

function disFlow(
  from: Uint8ClampedArray,
  to: Uint8ClampedArray,
  width: number,
  height: number,
): { fx: Float32Array; fy: Float32Array; fw: number; fh: number } {
  const coarse = pyramidFlow(from, to, width, height);
  const maxEdge = 480;
  const { w, h } =
    width >= height
      ? { w: maxEdge, h: Math.max(32, Math.round((height / width) * maxEdge) & ~1) }
      : { w: Math.max(32, Math.round((width / height) * maxEdge) & ~1), h: maxEdge };
  const ga = downGray(from, width, height, w, h);
  const gb = downGray(to, width, height, w, h);
  const up = upsampleFlow(coarse.fx, coarse.fy, coarse.fw, coarse.fh, w, h);
  inverseSearch(ga, gb, w, h, up.fx, up.fy);
  return { fx: up.fx, fy: up.fy, fw: w, fh: h };
}

function pyramidFlow(
  from: Uint8ClampedArray,
  to: Uint8ClampedArray,
  width: number,
  height: number,
): { fx: Float32Array; fy: Float32Array; fw: number; fh: number } {
  const scales = [8, 4];
  let fx: Float32Array | undefined;
  let fy: Float32Array | undefined;
  let lw = 0;
  let lh = 0;
  for (const scale of scales) {
    const w = Math.max(16, Math.floor(width / scale));
    const h = Math.max(16, Math.floor(height / scale));
    const ga = downGray(from, width, height, w, h);
    const gb = downGray(to, width, height, w, h);
    const search = scale === 8 ? 14 : 4;
    const block = scale === 8 ? 6 : 4;
    const step = Math.max(2, block >> 1);
    const r = estimateFlow(ga, gb, w, h, block, step, search, fx, fy, lw, lh);
    fx = r.fx;
    fy = r.fy;
    lw = w;
    lh = h;
  }
  return { fx: fx!, fy: fy!, fw: lw, fh: lh };
}

function lerpFlow(
  fx: Float32Array,
  fy: Float32Array,
  fw: number,
  fh: number,
  x: number,
  y: number,
  width: number,
  height: number,
): [number, number] {
  const px = Math.min(fw - 1, (x / width) * (fw - 1));
  const py = Math.min(fh - 1, (y / height) * (fh - 1));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(fw - 1, x0 + 1);
  const y1 = Math.min(fh - 1, y0 + 1);
  const tx = px - x0;
  const ty = py - y0;
  const i00 = y0 * fw + x0;
  const i10 = y0 * fw + x1;
  const i01 = y1 * fw + x0;
  const i11 = y1 * fw + x1;
  const mx =
    fx[i00]! * (1 - tx) * (1 - ty) +
    fx[i10]! * tx * (1 - ty) +
    fx[i01]! * (1 - tx) * ty +
    fx[i11]! * tx * ty;
  const my =
    fy[i00]! * (1 - tx) * (1 - ty) +
    fy[i10]! * tx * (1 - ty) +
    fy[i01]! * (1 - tx) * ty +
    fy[i11]! * tx * ty;
  return [mx * (width / fw), my * (height / fh)];
}

export function interpolateMidframe(
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  width: number,
  height: number,
  _quality: Quality,
  doColorMatch: boolean,
  t = 0.5,
): Uint8ClampedArray {
  const ab = disFlow(prev, next, width, height);
  const ba = disFlow(next, prev, width, height);
  const out = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [ax, ay] = lerpFlow(ab.fx, ab.fy, ab.fw, ab.fh, x, y, width, height);
      const [bx, by] = lerpFlow(ba.fx, ba.fy, ba.fw, ba.fh, x, y, width, height);
      const cons = Math.hypot(ax + bx, ay + by);
      const [ar, ag, abch] = sample(prev, width, height, x - t * ax, y - t * ay);
      const [br, bg, bbch] = sample(next, width, height, x - (1 - t) * bx, y - (1 - t) * by);
      let wA = 1 - t;
      let wB = t;
      if (cons > 10) {
        const magA = Math.hypot(ax, ay);
        const magB = Math.hypot(bx, by);
        if (magA + 6 < magB) {
          wA = 1;
          wB = 0;
        } else if (magB + 6 < magA) {
          wA = 0;
          wB = 1;
        }
      }
      const den = wA + wB || 1;
      const i = (y * width + x) * 4;
      out[i] = (ar * wA + br * wB) / den;
      out[i + 1] = (ag * wA + bg * wB) / den;
      out[i + 2] = (abch * wA + bbch * wB) / den;
      out[i + 3] = 255;
    }
  }

  return doColorMatch ? colorMatchNeighbors(out, prev, next, t) : out;
}
