/**
 * Soft-match generated frame to luma/chroma mean + contrast (std) of bracketing neighbors,
 * plus optional lightweight TPDF debanding/dithering for smooth 8-bit gradients (AI sky/fog).
 */

function rgbToYcbcr(r: number, g: number, b: number) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return { y, cb, cr };
}

function ycbcrToRgb(y: number, cb: number, cr: number) {
  const r = y + 1.402 * (cr - 128);
  const g = y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
  const b = y + 1.772 * (cb - 128);
  return {
    r: Math.max(0, Math.min(255, r)),
    g: Math.max(0, Math.min(255, g)),
    b: Math.max(0, Math.min(255, b)),
  };
}

interface Stats {
  y: number;
  yStd: number;
  cb: number;
  cr: number;
}

function statsOf(data: Uint8ClampedArray): Stats {
  const n = data.length / 4;
  if (!n) return { y: 0, yStd: 1, cb: 128, cr: 128 };
  // Stride by 2px for 4x speed on 4K frames with virtually identical global stats
  const step = n > 260_000 ? 8 : 4;
  let y = 0;
  let ySq = 0;
  let cb = 0;
  let cr = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += step) {
    const c = rgbToYcbcr(data[i]!, data[i + 1]!, data[i + 2]!);
    y += c.y;
    ySq += c.y * c.y;
    cb += c.cb;
    cr += c.cr;
    count++;
  }
  const my = y / count;
  const yStd = Math.sqrt(Math.max(1e-4, ySq / count - my * my));
  return { y: my, yStd, cb: cb / count, cr: cr / count };
}

/**
 * t-weighted mean + gentle contrast (std) match in YCbCr.
 * Prevents 1-frame luminance/contrast dips on synthesized midframes without causing banding.
 */
export function colorMatchNeighbors(
  generated: Uint8ClampedArray,
  prev: Uint8ClampedArray,
  next: Uint8ClampedArray,
  t = 0.5,
): Uint8ClampedArray {
  const w = Math.max(0, Math.min(1, t));
  const g = statsOf(generated);
  const a = statsOf(prev);
  const b = statsOf(next);
  const ty = a.y * (1 - w) + b.y * w;
  const tyStd = a.yStd * (1 - w) + b.yStd * w;
  const tcb = a.cb * (1 - w) + b.cb * w;
  const tcr = a.cr * (1 - w) + b.cr * w;

  const mix = 0.38;
  const dy = (ty - g.y) * mix;
  const dcb = (tcb - g.cb) * mix;
  const dcr = (tcr - g.cr) * mix;
  // Gentle clamped contrast match (prevents flat/washed synthetic frames without clipping)
  const rawGain = g.yStd > 4 ? tyStd / g.yStd : 1;
  const yGain = 1 + (Math.max(0.88, Math.min(1.12, rawGain)) - 1) * 0.35;

  const out = new Uint8ClampedArray(generated.length);
  for (let i = 0; i < generated.length; i += 4) {
    const c = rgbToYcbcr(generated[i]!, generated[i + 1]!, generated[i + 2]!);
    const matchedY = (c.y - g.y) * yGain + g.y + dy;
    const rgb = ycbcrToRgb(matchedY, c.cb + dcb, c.cr + dcr);
    out[i] = rgb.r;
    out[i + 1] = rgb.g;
    out[i + 2] = rgb.b;
    out[i + 3] = generated[i + 3]!;
  }
  return out;
}

/**
 * Lightweight gradient-aware Triangular-PDF (TPDF) deband/dither pass for 8-bit exports.
 * Smooths subtle 1–2 LSB banding in flat gradients (AI skies, fog, studio backdrops)
 * while leaving high-frequency edges untouched. Deterministic per-pixel + frame seed.
 */
export function applyTpdfDeband(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  frameSeed = 0,
  strength = 1.0,
): Uint8ClampedArray {
  if (strength <= 0 || width < 4 || height < 4) return rgba;
  const out = new Uint8ClampedArray(rgba);
  let s = ((frameSeed + 1) * 0x9e3779b1) >>> 0;
  const nextRand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const amp = Math.min(2.0, Math.max(0.25, strength)) * 0.85;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const o = (row + x) * 4;
      const oR = (row + x + 1) * 4;
      const oD = ((y + 1) * width + x) * 4;
      // Only touch smooth low-gradient pixels (preserves crisp edges/text/grain)
      const grad =
        Math.abs(rgba[oR]! - rgba[o]!) +
        Math.abs(rgba[oD]! - rgba[o]!) +
        Math.abs(rgba[oR + 1]! - rgba[o + 1]!) +
        Math.abs(rgba[oD + 1]! - rgba[o + 1]!);
      if (grad > 10) continue;

      // Triangular PDF noise in [-amp, +amp] (zero mean, breaks 8-bit contour lines cleanly)
      const tpdf = (nextRand() - nextRand()) * amp;
      const oL = (row + x - 1) * 4;
      const oU = ((y - 1) * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const avg = (rgba[o + c]! * 2 + rgba[oL + c]! + rgba[oR + c]! + rgba[oU + c]! + rgba[oD + c]!) / 6;
        const blended = rgba[o + c]! * 0.65 + avg * 0.35 + tpdf;
        out[o + c] = blended < 0 ? 0 : blended > 255 ? 255 : Math.round(blended);
      }
    }
  }
  return out;
}
