import { isPeak, localMedians, localRobustZ, median } from "./detect";
import { detectAnovaGrid, segmentShots } from "./cadence";
import { computeFlatness, pairFadeRatio } from "./luma";
import type {
  BlackFlashAnomaly,
  ClipTelemetry,
  ExtendedCadenceInfo,
  FlickerStats,
} from "./types";

function frameMeanAndStd(luma: Uint8Array): { mean: number; std: number } {
  const n = luma.length;
  if (!n) return { mean: 0, std: 0 };
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const v = luma[i]!;
    sum += v;
    sq += v * v;
  }
  const mean = sum / n;
  return { mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
}

/**
 * Detect accidental solid black frames and single-frame bright flashes (common AI / muxing defects).
 */
export function detectBlackAndFlashFrames(lumas: Uint8Array[]): {
  blackFrames: BlackFlashAnomaly[];
  flashFrames: BlackFlashAnomaly[];
} {
  if (lumas.length < 3) return { blackFrames: [], flashFrames: [] };
  const stats = lumas.map(frameMeanAndStd);
  const means = stats.map((s) => s.mean);
  const clipMed = median(means);

  const blackFrames: BlackFlashAnomaly[] = [];
  const flashFrames: BlackFlashAnomaly[] = [];

  for (let i = 0; i < stats.length; i++) {
    const cur = stats[i]!;
    const prevM = i > 0 ? means[i - 1]! : cur.mean;
    const nextM = i + 1 < means.length ? means[i + 1]! : cur.mean;
    const neighborMean = 0.5 * (prevM + nextM);

    // Solid black frame inside a lit clip (or abruptly darker than neighbors)
    if (cur.mean < 9 && cur.std < 7 && (clipMed > 22 || neighborMean > 24)) {
      blackFrames.push({ index: i, kind: "black", meanLuma: Number(cur.mean.toFixed(1)) });
      continue;
    }

    // Overexposed / white flash frame (isolated spike vs neighbors + uniform fade-ratio check)
    const fadeIn = i > 0 ? pairFadeRatio(lumas[i - 1]!, lumas[i]!) : 0;
    const fadeOut = i + 1 < lumas.length ? pairFadeRatio(lumas[i]!, lumas[i + 1]!) : 0;
    const uniformExposureJump = Math.max(fadeIn, fadeOut) >= 0.5;
    if (
      uniformExposureJump &&
      ((cur.mean > 242 && neighborMean < 210) ||
        (cur.mean - neighborMean > 55 && cur.mean > 190))
    ) {
      flashFrames.push({ index: i, kind: "flash", meanLuma: Number(cur.mean.toFixed(1)) });
    }
  }

  return { blackFrames, flashFrames };
}

/**
 * Measure frame-to-frame exposure / luminance flicker via second-order temporal differences
 * (ignores smooth fades and ramps; isolates alternating bright-dark jitter).
 */
export function measureLumaFlicker(lumas: Uint8Array[]): FlickerStats {
  if (lumas.length < 5) return { score: 0, severity: "none", peakDelta: 0 };
  const means = lumas.map((l) => {
    let s = 0;
    for (let i = 0; i < l.length; i++) s += l[i]!;
    return s / Math.max(1, l.length);
  });

  const secondDiffs: number[] = [];
  let peakDelta = 0;
  for (let i = 1; i < means.length - 1; i++) {
    // 2nd derivative: |mean[i] - 0.5*(mean[i-1] + mean[i+1])|
    const d2 = Math.abs(means[i]! - 0.5 * (means[i - 1]! + means[i + 1]!));
    secondDiffs.push(d2);
    if (d2 > peakDelta) peakDelta = d2;
  }

  secondDiffs.sort((a, b) => a - b);
  const p75 = secondDiffs[Math.floor(secondDiffs.length * 0.75)] ?? 0;
  const severity: FlickerStats["severity"] =
    p75 >= 2.8 ? "strong" : p75 >= 1.2 ? "mild" : "none";

  return {
    score: Number(p75.toFixed(2)),
    severity,
    peakDelta: Number(peakDelta.toFixed(2)),
  };
}

/** Guard against static / locked-off cameras where film grain alone can look like small MAD peaks. */
export function isStaticCamera(scores: number[]): boolean {
  if (scores.length < 4) return false;
  return median(scores) < 0.72;
}

/**
 * Extended cadence estimator covering Mod-3, Mod-4, Mod-5, Mod-6, 12, 24, and 40f intervals
 * with an explicit confidence percentage (0–100%).
 */
export function analyzeExtendedCadence(
  scores: number[],
  cutSet?: Set<number>,
): ExtendedCadenceInfo | null {
  if (scores.length < 10) return null;
  const lmeds = localMedians(scores, 6, cutSet);
  const lz = localRobustZ(scores, 16, cutSet);

  const peaks: number[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet?.has(i)) continue;
    if (!isPeak(scores, i)) continue;
    const ratio = scores[i]! / (lmeds[i] || 1e-6);
    if (ratio >= 1.22 || lz[i]! >= 1.8) peaks.push(i);
  }
  if (peaks.length < 3) return null;

  const candidatePeriods = [3, 4, 5, 6, 8, 12, 24, 40];
  let best: ExtendedCadenceInfo | null = null;

  for (const p of candidatePeriods) {
    if (p * 2 >= scores.length) continue;
    let lagHits = 0;
    for (let a = 0; a < peaks.length; a++) {
      for (let b = a + 1; b < peaks.length; b++) {
        const d = peaks[b]! - peaks[a]!;
        if (d > p + 1) break;
        if (Math.abs(d - p) <= 0.5) {
          lagHits++;
          break;
        }
      }
    }
    const lagRatio = lagHits / Math.max(1, peaks.length - 1);

    let bestPhase = 0;
    let bestAligned = 0;
    for (let ph = 0; ph < p; ph++) {
      let c = 0;
      for (const idx of peaks) {
        const rem = ((idx - ph) % p + p) % p;
        if (rem === 0) c++;
      }
      if (c > bestAligned) {
        bestAligned = c;
        bestPhase = ph;
      }
    }

    const phaseRatio = bestAligned / peaks.length;
    const confidence = Math.round(Math.min(100, Math.max(lagRatio, phaseRatio) * 100));
    if (confidence >= 45 && (!best || confidence > best.confidencePct)) {
      best = {
        period: p,
        phase: bestPhase,
        confidencePct: confidence,
        phaseShifting: phaseRatio < 0.82 && lagRatio >= 0.5,
      };
    }
  }

  return best;
}

/**
 * Fast strided Structural Similarity (SSIM) on luma in [0, 1] between two same-sized frames.
 * Used alongside Laplacian Sharpness for comprehensive objective quality assurance.
 */
export function computeSsim(a: ImageData, b: ImageData): number {
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  if (w < 8 || h < 8) return 1;

  const stride = Math.max(1, Math.floor(Math.max(w, h) / 240));
  const da = a.data;
  const db = b.data;
  const lumaA = (x: number, y: number) => {
    const o = (y * a.width + x) * 4;
    return 0.299 * da[o]! + 0.587 * da[o + 1]! + 0.114 * da[o + 2]!;
  };
  const lumaB = (x: number, y: number) => {
    const o = (y * b.width + x) * 4;
    return 0.299 * db[o]! + 0.587 * db[o + 1]! + 0.114 * db[o + 2]!;
  };

  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const patch = 4;
  let ssimSum = 0;
  let patches = 0;

  for (let y = 0; y <= h - patch * stride; y += patch * stride) {
    for (let x = 0; x <= w - patch * stride; x += patch * stride) {
      let ma = 0;
      let mb = 0;
      let sa = 0;
      let sb = 0;
      let sab = 0;
      let n = 0;
      for (let py = 0; py < patch; py++) {
        for (let px = 0; px < patch; px++) {
          const va = lumaA(x + px * stride, y + py * stride);
          const vb = lumaB(x + px * stride, y + py * stride);
          ma += va;
          mb += vb;
          sa += va * va;
          sb += vb * vb;
          sab += va * vb;
          n++;
        }
      }
      ma /= n;
      mb /= n;
      const varA = Math.max(0, sa / n - ma * ma);
      const varB = Math.max(0, sb / n - mb * mb);
      const cov = sab / n - ma * mb;
      const num = (2 * ma * mb + c1) * (2 * cov + c2);
      const den = (ma * ma + mb * mb + c1) * (varA + varB + c2);
      ssimSum += den > 0 ? num / den : 1;
      patches++;
    }
  }

  return patches ? Math.max(0, Math.min(1, ssimSum / patches)) : 1;
}

/** Synthesized frame structural coherence against its bracketing originals (average SSIM). */
export function computeSynthSsim(synth: ImageData, prev: ImageData, next: ImageData): number {
  return 0.5 * (computeSsim(synth, prev) + computeSsim(synth, next));
}

export function buildClipTelemetry(
  lumas: Uint8Array[],
  scores: number[],
  cutSet?: Set<number>,
): ClipTelemetry {
  const { blackFrames, flashFrames } = detectBlackAndFlashFrames(lumas);
  const flicker = measureLumaFlicker(lumas);
  const staticCamera = isStaticCamera(scores);
  const med = scores.length ? median(scores) : 0;
  const peak = scores.length ? Math.max(...scores) : 0;
  const extendedCadence = analyzeExtendedCadence(scores, cutSet);
  const anovaGrid = detectAnovaGrid(scores, cutSet);
  const shots = segmentShots(scores, lumas.length, cutSet, lumas);
  const limitedAnimation = shots.some((s) => s.isLimitedAnimation);

  let flatness = 0;
  if (lumas.length) {
    const len = lumas[0]!.length;
    const w = len % 160 === 0 ? 160 : len % 96 === 0 ? 96 : Math.max(2, Math.round(Math.sqrt(len)));
    const h = Math.max(2, Math.floor(len / w));
    let sum = 0;
    let cnt = 0;
    const stride = Math.max(1, Math.floor(lumas.length / 12));
    for (let i = 0; i < lumas.length; i += stride) {
      sum += computeFlatness(lumas[i]!, w, h);
      cnt++;
    }
    flatness = cnt ? Number((sum / cnt).toFixed(2)) : 0;
  }

  return {
    blackFrames,
    flashFrames,
    flicker,
    staticCamera,
    medianMotion: Number(med.toFixed(2)),
    peakMotion: Number(peak.toFixed(2)),
    extendedCadence,
    limitedAnimation,
    flatness,
    anovaGrid,
  };
}

/** Blend synthesized frame with a weighted anchor blend when occlusion feathering is requested (< 100%). */
export function blendFrameStrength(
  synth: ImageData,
  prev: ImageData,
  next: ImageData,
  t: number,
  strengthPct: number,
): ImageData {
  if (strengthPct >= 99) return synth;
  const alpha = Math.max(0.2, Math.min(1, strengthPct / 100));
  const anchor = t <= 0.5 ? prev : next;
  if (anchor.width !== synth.width || anchor.height !== synth.height) return synth;
  const out = new Uint8ClampedArray(synth.data.length);
  const s = synth.data;
  const a = anchor.data;
  const inv = 1 - alpha;
  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.round(s[i]! * alpha + a[i]! * inv);
    out[i + 1] = Math.round(s[i + 1]! * alpha + a[i + 1]! * inv);
    out[i + 2] = Math.round(s[i + 2]! * alpha + a[i + 2]! * inv);
    out[i + 3] = 255;
  }
  return typeof ImageData !== "undefined"
    ? new ImageData(out, synth.width, synth.height)
    : ({ width: synth.width, height: synth.height, data: out, colorSpace: "srgb" } as ImageData);
}
