import { detectBoth, extrasToRuns, median, pairMad, percentile } from "./detect";
import {
  buildCadenceCells,
  buildSeamCellsForDrops,
  detectCadencePulsation,
  estimateCadenceGain,
} from "./cadence";
import { buildClipTelemetry } from "./diagnostics";
import { lumaFromImageData } from "./luma";
import { buildTimelineSlots } from "./timeline";
import type {
  CellNudge,
  ClipDiagnosis,
  DropRepairStyle,
  FrameQaInfo,
  FreezeMode,
  JumpMarker,
  PostRepairQa,
  TaskMode,
  VfrInfo,
} from "./types";

/**
 * Fast 3×3 Laplacian sharpness variance on luma (strided for speed on 1080p/4K).
 * Used to catch 1-frame sharpness blinks on synthesized frames (ratio < 0.78).
 */
export function laplacianVariance(img: ImageData): number {
  const { width: w, height: h, data: d } = img;
  if (w < 4 || h < 4) return 0;
  const stride = Math.max(1, Math.floor(Math.max(w, h) / 480));
  const lumaAt = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    return 0.299 * d[o]! + 0.587 * d[o + 1]! + 0.114 * d[o + 2]!;
  };
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = stride; y < h - stride; y += stride) {
    for (let x = stride; x < w - stride; x += stride) {
      const c = lumaAt(x, y);
      const lap =
        lumaAt(x - stride, y) +
        lumaAt(x + stride, y) +
        lumaAt(x, y - stride) +
        lumaAt(x, y + stride) -
        4 * c;
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return Math.max(0, sumSq / n - mean * mean);
}

/** Sharpness ratio of a synthesized frame relative to the mean of its bracketing originals. */
export function computeSharpnessRatio(
  synth: ImageData,
  prev: ImageData,
  next: ImageData,
): number {
  const ref = 0.5 * (laplacianVariance(prev) + laplacianVariance(next));
  if (ref < 1e-4) return 1;
  return laplacianVariance(synth) / ref;
}

export interface PostGateResult {
  /** False when the synthesized frame has severe warp residual and should roll back to nearest original. */
  accepted: boolean;
  /** True when the synthesized frame closely mimics a naive double-exposure cross-fade instead of warped motion. */
  ghostWarning: boolean;
  /** max(MAD(prev, synth), MAD(synth, next)) / max(MAD(prev, next), 1). Healthy midframe < ~1.1. */
  residualRatio: number;
}

/**
 * Fast strided Post-Gate & Double-Image Ghosting Guard (inspired by Glide & Even-frames).
 * Runs in <3ms even on 4K frames:
 * 1) Residual gate: if max(MAD(A,M), MAD(M,B)) > max(1.28 * MAD(A,B), MAD(A,B) + 6), the warp broke.
 * 2) Ghosting check: if M is suspiciously close to a naive cross-fade (1-t)*A + t*B AND loses sharpness,
 *    flag double-image ghosting (which looks falsely smooth on motion curves!).
 */
export function evaluatePostGate(
  synth: ImageData,
  prev: ImageData,
  next: ImageData,
  t = 0.5,
  sharpRatio = 1,
): PostGateResult {
  const w = Math.min(synth.width, prev.width, next.width);
  const h = Math.min(synth.height, prev.height, next.height);
  if (w < 8 || h < 8) return { accepted: true, ghostWarning: false, residualRatio: 0.7 };

  const stride = Math.max(1, Math.floor(Math.max(w, h) / 240));
  const ds = synth.data;
  const da = prev.data;
  const db = next.data;
  const wA = 1 - Math.max(0, Math.min(1, t));
  const wB = 1 - wA;

  let sumAB = 0;
  let sumAM = 0;
  let sumMB = 0;
  let sumBlend = 0;
  let n = 0;

  for (let y = 0; y < h; y += stride) {
    for (let x = 0; x < w; x += stride) {
      const os = (y * synth.width + x) * 4;
      const oa = (y * prev.width + x) * 4;
      const ob = (y * next.width + x) * 4;
      const la = 0.299 * da[oa]! + 0.587 * da[oa + 1]! + 0.114 * da[oa + 2]!;
      const lb = 0.299 * db[ob]! + 0.587 * db[ob + 1]! + 0.114 * db[ob + 2]!;
      const lm = 0.299 * ds[os]! + 0.587 * ds[os + 1]! + 0.114 * ds[os + 2]!;
      const blend = wA * la + wB * lb;
      sumAB += Math.abs(la - lb);
      sumAM += Math.abs(la - lm);
      sumMB += Math.abs(lm - lb);
      sumBlend += Math.abs(lm - blend);
      n++;
    }
  }

  if (!n) return { accepted: true, ghostWarning: false, residualRatio: 0.7 };
  const dAB = sumAB / n;
  const dAM = sumAM / n;
  const dMB = sumMB / n;
  const dBlend = sumBlend / n;
  const worst = Math.max(dAM, dMB);
  const residualRatio = worst / Math.max(dAB, 1e-3);

  // If the pair is nearly static, don't falsely reject due to tiny compression noise
  const accepted = dAB < 1.5 || worst <= Math.max(dAB * 1.28, dAB + 6.0);

  // Double-image ghosting: matches naive linear cross-fade much closer than motion-warped frame + visibly soft
  const ghostWarning =
    dAB >= 6.0 &&
    t >= 0.2 &&
    t <= 0.8 &&
    dBlend < Math.min(dAM, dMB) * 0.24 &&
    sharpRatio < 0.72;

  return {
    accepted,
    ghostWarning,
    residualRatio: Number(residualRatio.toFixed(3)),
  };
}

/** Downsample an ImageData to exact analysis luma dimensions for real post-repair score curves. */
function downscaleLuma(img: ImageData, targetW: number, targetH: number): Uint8Array {
  if (typeof document !== "undefined") {
    const src = document.createElement("canvas");
    src.width = img.width;
    src.height = img.height;
    src.getContext("2d")!.putImageData(img, 0, 0);
    const dst = document.createElement("canvas");
    dst.width = targetW;
    dst.height = targetH;
    const ctx = dst.getContext("2d")!;
    ctx.drawImage(src, 0, 0, targetW, targetH);
    return lumaFromImageData(ctx.getImageData(0, 0, targetW, targetH));
  }
  const out = new Uint8Array(targetW * targetH);
  const { width: sw, height: sh, data } = img;
  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / targetH));
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / targetW));
      const o = (sy * sw + sx) * 4;
      out[y * targetW + x] = (0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!) | 0;
    }
  }
  return out;
}

/**
 * Robust clip evenness metrics (inspired by Even-frames):
 * - cv & peak (global)
 * - p90 unevenness: 90th-percentile local disagreement |step / localNeighbor - 1|
 * - thirdHitch: 3rd-largest local jump ratio (robust against 1 honest start-of-motion frame)
 */
function curveStats(arr: number[]) {
  if (!arr.length) return { cv: 0, peak: 1, p90: 0, thirdHitch: 1 };
  const med = median(arr) || 1e-6;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  const variance = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / arr.length;

  const localDisagreements: number[] = [];
  const localRatios: number[] = [];
  for (let i = 0; i < arr.length; i++) {
    const neigh: number[] = [];
    for (const d of [-2, -1, 1, 2]) {
      const j = i + d;
      if (j >= 0 && j < arr.length) neigh.push(arr[j]!);
    }
    const base = neigh.length ? median(neigh) : med;
    const r = base > 0.15 ? arr[i]! / base : 1;
    localRatios.push(r);
    localDisagreements.push(Math.abs(r - 1));
  }
  const sortedRatios = [...localRatios].sort((a, b) => b - a);
  const thirdHitch = sortedRatios[Math.min(2, sortedRatios.length - 1)] ?? 1;

  return {
    cv: Math.sqrt(variance) / med,
    peak: Math.max(...arr) / med,
    p90: percentile(localDisagreements, 0.9),
    thirdHitch,
  };
}

/**
 * Measure ACTUAL post-repair motion scores directly from the synthesized frames,
 * mapped onto the original frame index timeline for overlay comparison on ScoreGraph.
 */
export function computePostRepairQa(
  origLumas: Uint8Array[],
  origScores: number[],
  repaired: Map<number, ImageData[]>,
  replaced: Map<number, ImageData>,
  removed: Set<number>,
  analysisW: number,
  analysisH: number,
  frameQa: Map<number, FrameQaInfo>,
): PostRepairQa | null {
  if (!origLumas.length || (!repaired.size && !replaced.size && !removed.size)) return null;

  const repLumas = new Map<number, Uint8Array>();
  for (const [idx, img] of replaced) {
    repLumas.set(idx, downscaleLuma(img, analysisW, analysisH));
  }
  const insLumas = new Map<number, Uint8Array[]>();
  for (const [after, frames] of repaired) {
    insLumas.set(
      after,
      frames.map((img) => downscaleLuma(img, analysisW, analysisH)),
    );
  }

  const { slots } = buildTimelineSlots(
    origLumas.length,
    repaired,
    new Set(replaced.keys()),
    removed,
  );
  const timelineLumas: Uint8Array[] = [];
  for (const slot of slots) {
    if (slot.kind === "orig") timelineLumas.push(origLumas[slot.i]!);
    else if (slot.kind === "rep") timelineLumas.push(repLumas.get(slot.i) ?? origLumas[slot.i]!);
    else {
      const arr = insLumas.get(slot.after);
      timelineLumas.push(arr?.[slot.k] ?? origLumas[slot.after]!);
    }
  }

  const fullAfterScores: number[] = [];
  for (let i = 0; i < timelineLumas.length - 1; i++) {
    fullAfterScores.push(pairMad(timelineLumas[i]!, timelineLumas[i + 1]!));
  }

  const effLuma = (idx: number) => repLumas.get(idx) ?? origLumas[idx]!;
  const prevKeptIndex = (from: number): number | null => {
    for (let k = from; k >= 0; k--) {
      if (!removed.has(k)) return k;
    }
    return null;
  };
  const nextKeptIndex = (from: number): number | null => {
    for (let k = from; k < origLumas.length; k++) {
      if (!removed.has(k)) return k;
    }
    return null;
  };
  const pairMaxWithInserts = (aIdx: number, bIdx: number): number => {
    const a = effLuma(aIdx);
    const b = effLuma(bIdx);
    const ins = insLumas.get(aIdx);
    if (!ins || !ins.length) return pairMad(a, b);
    const seq = [a, ...ins, b];
    let maxSub = 0;
    for (let k = 0; k < seq.length - 1; k++) {
      const d = pairMad(seq[k]!, seq[k + 1]!);
      if (d > maxSub) maxSub = d;
    }
    return maxSub;
  };

  const scoresAfter: number[] = new Array(origScores.length);
  const fallbackMed = fullAfterScores.length ? median(fullAfterScores) : 0;
  for (let i = 0; i < origScores.length; i++) {
    if (!removed.has(i) && !removed.has(i + 1)) {
      const hasIns = Boolean(insLumas.get(i)?.length);
      if (hasIns || repLumas.has(i) || repLumas.has(i + 1)) {
        scoresAfter[i] = pairMaxWithInserts(i, i + 1);
      } else {
        scoresAfter[i] = origScores[i]!;
      }
    } else {
      const pk = prevKeptIndex(i);
      const nk = nextKeptIndex(i + 1);
      if (pk != null && nk != null) {
        scoresAfter[i] = pairMaxWithInserts(pk, nk);
      } else {
        scoresAfter[i] = fallbackMed;
      }
    }
  }

  const before = curveStats(origScores);
  const after = curveStats(fullAfterScores);

  let sharpSum = 0;
  let sharpN = 0;
  let ssimSum = 0;
  let ssimN = 0;
  let softCount = 0;
  let gatedCount = 0;
  let ghostCount = 0;
  for (const qa of frameQa.values()) {
    if (qa.gated) gatedCount++;
    if (qa.ghostWarning) ghostCount++;
    if (Number.isFinite(qa.sharpRatio)) {
      sharpSum += qa.sharpRatio;
      sharpN++;
      if (qa.softWarning) softCount++;
    }
    if (typeof qa.ssim === "number" && Number.isFinite(qa.ssim)) {
      ssimSum += qa.ssim;
      ssimN++;
    }
  }

  // Re-diagnosis verdict: ghosting or severe regressions outrank raw smoothness numbers
  let verdict: PostRepairQa["verdict"] = "improved";
  if (ghostCount > 0 || (gatedCount > 0 && gatedCount >= Math.max(1, frameQa.size * 0.5))) {
    verdict = "warning";
  } else if (after.p90 <= 0.16 && after.thirdHitch <= 1.28) {
    verdict = "clean";
  } else if (after.cv < before.cv * 0.96 || after.thirdHitch < before.thirdHitch * 0.94) {
    verdict = "improved";
  } else {
    verdict = "unchanged";
  }

  return {
    scoresAfter,
    beforeCv: before.cv,
    afterCv: after.cv,
    beforePeak: before.peak,
    afterPeak: after.peak,
    p90Before: before.p90,
    p90After: after.p90,
    thirdHitchBefore: before.thirdHitch,
    thirdHitchAfter: after.thirdHitch,
    avgSharpRatio: sharpN ? sharpSum / sharpN : null,
    avgSsim: ssimN ? ssimSum / ssimN : null,
    softCount,
    gatedCount,
    ghostCount,
    verdict,
  };
}

/**
 * Conservative ETA strictly from measured steady-state frames (excludes cold warm-up).
 * Returns null until at least 2 steady-state frames have completed.
 */
export function computeSteadyEta(
  steadyMsSamples: number[],
  remainingFrames: number,
): string | null {
  if (steadyMsSamples.length < 2 || remainingFrames <= 0) return null;
  const recent = steadyMsSamples.slice(-8);
  const medMs = median(recent);
  const loSec = Math.max(1, Math.round((medMs * remainingFrames * 0.85) / 1000));
  const hiSec = Math.max(loSec + 1, Math.round((medMs * remainingFrames * 1.25) / 1000));
  const fmt = (sec: number) =>
    sec >= 90 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
  return `~${fmt(loSec)}–${fmt(hiSec)} left`;
}

export interface DiffHeatmapResult {
  image: ImageData;
  /** Percentage of sampled pixels with noticeable change (mean RGB delta >= 2). */
  changedPct: number;
  /** Peak channel-mean delta across the frame in [0..255]. */
  maxDelta: number;
}

let diffResampleA: HTMLCanvasElement | null = null;
let diffResampleB: HTMLCanvasElement | null = null;

function resampleToSize(
  img: ImageData,
  targetW: number,
  targetH: number,
  slot: "a" | "b",
): ImageData {
  if (img.width === targetW && img.height === targetH) return img;
  if (typeof document !== "undefined") {
    let src = slot === "a" ? diffResampleA : diffResampleB;
    if (!src) {
      src = document.createElement("canvas");
      if (slot === "a") diffResampleA = src;
      else diffResampleB = src;
    }
    if (src.width !== img.width || src.height !== img.height) {
      src.width = img.width;
      src.height = img.height;
    }
    src.getContext("2d")!.putImageData(img, 0, 0);
    const dst = document.createElement("canvas");
    dst.width = targetW;
    dst.height = targetH;
    const ctx = dst.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, targetW, targetH);
    return ctx.getImageData(0, 0, targetW, targetH);
  }
  const out = new ImageData(targetW, targetH);
  const d = img.data;
  const o = out.data;
  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y * img.height) / targetH));
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x * img.width) / targetW));
      const si = (sy * img.width + sx) * 4;
      const di = (y * targetW + x) * 4;
      o[di] = d[si]!;
      o[di + 1] = d[si + 1]!;
      o[di + 2] = d[si + 2]!;
      o[di + 3] = 255;
    }
  }
  return out;
}

/**
 * Fast, legible amplified pixel-difference heatmap for interactive VFX review.
 * Handles both matched-size and cross-resolution pairs (e.g. 4K Original vs 480p Fast Preview),
 * rendering a subtle 22% monochrome structural ghost of Frame A under unchanged areas while
 * changed pixels glow amber -> crimson -> white-hot.
 */
export function buildDiffHeatmapPreview(
  a: ImageData,
  b: ImageData,
  gain = 4,
  maxWidth = 960,
): DiffHeatmapResult {
  const sameSize = a.width === b.width && a.height === b.height;
  let imgA = a;
  let imgB = b;

  if (!sameSize) {
    const targetW = Math.max(
      1,
      Math.min(maxWidth > 0 ? maxWidth : Math.min(a.width, b.width), Math.min(a.width, b.width)),
    );
    const targetH = Math.max(1, Math.round((targetW * a.height) / Math.max(1, a.width)));
    imgA = resampleToSize(a, targetW, targetH, "a");
    imgB = resampleToSize(b, targetW, targetH, "b");
  }

  const srcW = Math.min(imgA.width, imgB.width);
  const srcH = Math.min(imgA.height, imgB.height);
  const step = maxWidth > 0 && srcW > maxWidth ? Math.ceil(srcW / maxWidth) : 1;
  const w = Math.max(1, Math.floor(srcW / step));
  const h = Math.max(1, Math.floor(srcH / step));
  const out = new ImageData(w, h);
  const da = imgA.data;
  const db = imgB.data;
  const dst = out.data;

  let changed = 0;
  let maxDelta = 0;
  const total = w * h;

  for (let y = 0; y < h; y++) {
    const sy = y * step;
    const rowA = sy * imgA.width;
    const rowB = sy * imgB.width;
    const rowOut = y * w;
    for (let x = 0; x < w; x++) {
      const sx = x * step;
      const ia = (rowA + sx) * 4;
      const ib = (rowB + sx) * 4;
      const io = (rowOut + x) * 4;

      const ar = da[ia]!;
      const ag = da[ia + 1]!;
      const ab = da[ia + 2]!;
      const dr = Math.abs(ar - db[ib]!);
      const dg = Math.abs(ag - db[ib + 1]!);
      const dbv = Math.abs(ab - db[ib + 2]!);
      const raw = (dr + dg + dbv) / 3;
      if (raw >= 2) changed++;
      if (raw > maxDelta) maxDelta = raw;

      const mag = Math.min(255, Math.round(raw * gain));
      const base = Math.round((0.299 * ar + 0.587 * ag + 0.114 * ab) * 0.22);

      if (mag <= 4) {
        dst[io] = base;
        dst[io + 1] = base;
        dst[io + 2] = Math.min(255, base + 2);
      } else if (mag < 128) {
        const t = mag / 128;
        dst[io] = Math.min(255, Math.round(base * (1 - t) + 235 * t));
        dst[io + 1] = Math.min(255, Math.round(base * (1 - t) + 158 * t));
        dst[io + 2] = Math.min(255, Math.round(base * (1 - t) + 38 * t));
      } else {
        const t = (mag - 128) / 127;
        dst[io] = Math.min(255, Math.round(235 + t * 20));
        dst[io + 1] = Math.round(158 - t * 102);
        dst[io + 2] = Math.round(38 + t * 26);
      }
      dst[io + 3] = 255;
    }
  }

  return {
    image: out,
    changedPct: total ? (changed / total) * 100 : 0,
    maxDelta: Math.round(maxDelta),
  };
}

/** Build an amplified pixel-difference heatmap between two same-sized frames for visual QA. */
export function buildDiffHeatmap(a: ImageData, b: ImageData, gain = 4): ImageData {
  return buildDiffHeatmapPreview(a, b, gain, 0).image;
}

/**
 * Compute which output frame keys in `repaired`, `replaced`, and `removed` remain owned by the
 * active markers after a marker is deleted or bulk-filtered in Studio mode.
 */
export function computeActiveOutputKeys(opts: {
  taskMode: TaskMode;
  dropStyle: DropRepairStyle;
  freezeMode: FreezeMode;
  midCount: number;
  markers: JumpMarker[];
  scores: number[];
  frameCount: number;
  cutSet?: Set<number>;
  lumas?: Uint8Array[];
  lumaWidth?: number;
  cellNudges?: Map<number, CellNudge>;
}): {
  repairedKeys: Set<number>;
  replacedKeys: Set<number>;
  removedKeys: Set<number>;
} {
  const repairedKeys = new Set<number>();
  const replacedKeys = new Set<number>();
  const removedKeys = new Set<number>();
  const {
    taskMode,
    dropStyle,
    freezeMode,
    midCount,
    markers,
    scores,
    frameCount,
    cutSet,
    lumas,
    lumaWidth,
    cellNudges,
  } = opts;

  if (frameCount < 2 || markers.length === 0) {
    return { repairedKeys, replacedKeys, removedKeys };
  }

  if (taskMode === "cadence") {
    const cells = buildCadenceCells(
      scores,
      markers.map((m) => m.afterIndex),
      frameCount,
      cutSet,
      lumas,
      lumaWidth,
      cellNudges,
    );
    for (const c of cells) {
      for (const s of c.slots) replacedKeys.add(s.outIndex);
    }
    return { repairedKeys, replacedKeys, removedKeys };
  }

  if (taskMode === "freezes" || taskMode === "both") {
    const freezeIndices = markers
      .filter((m) => taskMode === "freezes" || m.kind === "freeze")
      .map((m) => m.afterIndex);
    const runs = extrasToRuns(freezeIndices, frameCount, cutSet, scores);
    for (const r of runs) {
      for (const x of r.extras) {
        if (freezeMode === "remove") removedKeys.add(x);
        else replacedKeys.add(x);
      }
    }
  }

  if (taskMode === "drops" || taskMode === "both") {
    const dropMarks = markers.filter((m) => m.kind !== "freeze");
    if (dropStyle === "seam") {
      const midCounts = new Map<number, number>();
      for (const m of dropMarks) {
        midCounts.set(m.afterIndex, Math.max(1, Math.min(4, m.midCountOverride ?? midCount)));
      }
      const cells = buildSeamCellsForDrops(
        scores,
        dropMarks.map((m) => m.afterIndex),
        frameCount,
        cutSet,
        lumas,
        lumaWidth,
        4,
        midCounts,
      );
      for (const c of cells) {
        for (const s of c.slots) replacedKeys.add(s.outIndex);
      }
    } else {
      for (const m of dropMarks) repairedKeys.add(m.afterIndex);
    }
  }

  return { repairedKeys, replacedKeys, removedKeys };
}

/**
 * Automatic 15ms forensic triage on clip load: classifies Drops vs Freezes (Held vs Inserted)
 * vs Mod-4/5 AI Pulsation vs subtle ANOVA GRID wobble vs Hard Cuts + Limited Animation + VFR.
 */
export function diagnoseClip(
  lumas: Uint8Array[],
  thumbs: ImageData[] | undefined,
  fps: number,
  vfr?: VfrInfo,
): ClipDiagnosis {
  const baseOpts = {
    threshold: 2.6,
    cadence: "auto" as const,
    customPeriod: 24,
    preset: "hybrid" as const,
    skipSceneCuts: true,
  };
  const bothRes = detectBoth(lumas, baseOpts, thumbs);
  const cadRes = detectCadencePulsation(lumas, baseOpts, thumbs);
  const cutSet = new Set(bothRes.sceneCuts.map((c) => c.afterIndex));
  const freezeMarks = bothRes.markers.filter((m) => m.kind === "freeze");
  const dropMarks = bothRes.markers.filter((m) => m.kind !== "freeze");
  const freezeRuns = extrasToRuns(
    freezeMarks.map((m) => m.afterIndex),
    lumas.length,
    cutSet,
    bothRes.scores,
  );
  const cells = buildCadenceCells(
    cadRes.scores,
    cadRes.markers.map((m) => m.afterIndex),
    lumas.length,
    cutSet,
    lumas,
  );
  const gain = cells.length ? estimateCadenceGain(cadRes.scores, cells) : null;
  const telemetry = buildClipTelemetry(lumas, bothRes.scores, cutSet);

  const insertedRuns = freezeRuns.filter((r) => r.kind === "inserted").length;
  const heldRuns = freezeRuns.length - insertedRuns;
  const maxFreezeRunLen = freezeRuns.reduce((mx, r) => Math.max(mx, r.extras.length), 0);

  const counts = {
    drops: dropMarks.length,
    freezes: freezeMarks.length,
    freezeRuns: freezeRuns.length,
    cadenceCells: cells.length,
    cadenceSynthFrames: gain?.framesToSynthesize ?? 0,
    sceneCuts: bothRes.sceneCuts.length,
    blackFrames: telemetry.blackFrames.length,
    flashFrames: telemetry.flashFrames.length,
  };

  const inferredPeriod =
    cadRes.inferredPeriod ??
    bothRes.inferredPeriod ??
    telemetry.extendedCadence?.period ??
    telemetry.anovaGrid?.period ??
    null;
  const vfrSuffix = vfr?.isVfr ? ` · VFR jitter ${vfr.jitterPct.toFixed(0)}%` : ` · CFR ${fps} fps`;
  const cutSuffix = counts.sceneCuts
    ? ` · ${counts.sceneCuts} cut${counts.sceneCuts === 1 ? "" : "s"} guarded`
    : "";
  const anomalySuffix =
    counts.blackFrames || counts.flashFrames
      ? ` · ${counts.blackFrames ? `${counts.blackFrames} black` : ""}${
          counts.blackFrames && counts.flashFrames ? " + " : ""
        }${counts.flashFrames ? `${counts.flashFrames} flash` : ""}f`
      : "";

  const isModPulsation =
    counts.cadenceCells >= 4 &&
    gain != null &&
    maxFreezeRunLen <= 2 &&
    ((inferredPeriod != null &&
      inferredPeriod >= 3 &&
      inferredPeriod <= 6 &&
      (counts.freezes === 0 || (counts.cadenceCells >= 6 && gain.afterCv < gain.beforeCv * 0.85))) ||
      (gain.beforeCv > 0.25 && gain.afterCv < gain.beforeCv * 0.72));

  let recommendedMode: TaskMode = "drops";
  let headline: string;
  let detail: string;

  if (telemetry.limitedAnimation && counts.drops === 0) {
    recommendedMode = "drops";
    headline = `Limited / drawn animation detected (2s/3s)${cutSuffix}${vfrSuffix}`;
    detail =
      "Intentional stylized held frames detected — Cadence Smooth skipped automatically so artistic animation timing stays crisp.";
  } else if (isModPulsation && gain) {
    recommendedMode = "cadence";
    headline = inferredPeriod
      ? `Mod-${inferredPeriod} AI pulsation · ${counts.cadenceCells} hitch cells${cutSuffix}${anomalySuffix}${vfrSuffix}`
      : `Cadence pulsation · ${counts.cadenceCells} hitch cells${cutSuffix}${anomalySuffix}${vfrSuffix}`;
    detail =
      counts.freezes > 0
        ? `Periodic micro-holds paired with catch-up jumps. Cadence smooth fixes ${counts.cadenceSynthFrames} interior frames (CV ${gain.beforeCv.toFixed(2)} → ${gain.afterCv.toFixed(2)}) with exact duration & synced audio.`
        : `Micro-stalls paired with catch-up jumps (0 duplicate freezes). Cadence smooth fixes ${counts.cadenceSynthFrames} interior frames (CV ${gain.beforeCv.toFixed(2)} → ${gain.afterCv.toFixed(2)}) with exact duration & synced audio.`;
  } else if (counts.freezeRuns > 0 && counts.drops > 0) {
    recommendedMode = "both";
    headline = `Mixed defects · ${counts.freezeRuns} freeze hold${counts.freezeRuns === 1 ? "" : "s"} + ${counts.drops} drop${counts.drops === 1 ? "" : "s"}${cutSuffix}${anomalySuffix}${vfrSuffix}`;
    detail = "Use Both mode: fills duplicate holds first while ignoring hold exit spikes, then repairs remaining skips.";
  } else if (counts.freezeRuns > 0) {
    recommendedMode = "freezes";
    const repeatBreakdown =
      insertedRuns > 0 && heldRuns === 0
        ? `Inserted duplicate${insertedRuns === 1 ? "" : "s"} · ${insertedRuns} extra cop${insertedRuns === 1 ? "y" : "ies"}`
        : `Duplicate freezes · ${counts.freezeRuns} hold${counts.freezeRuns === 1 ? "" : "s"} (${counts.freezes} copies)`;
    headline = `${repeatBreakdown}${cutSuffix}${anomalySuffix}${vfrSuffix}`;
    detail =
      insertedRuns > 0 && heldRuns === 0
        ? "Extra copies with normal motion after them — Freeze Remove strips them cleanly without synthetic blur, or use Fill-hold to keep duration."
        : "Use Freeze Fill-hold to interpolate across stuck frames while keeping duration and audio intact.";
  } else if (counts.drops > 0) {
    recommendedMode = "drops";
    headline = `Skipped frames · ${counts.drops} jump${counts.drops === 1 ? "" : "s"}${inferredPeriod ? ` (~${inferredPeriod}f cadence)` : ""}${cutSuffix}${anomalySuffix}${vfrSuffix}`;
    detail = telemetry.staticCamera
      ? "Static/low-motion camera detected — inspect marks closely to avoid repairing pure film grain."
      : "Use Drops mode (Insert frame or Duration-locked Seam spread) to fix marked jumps while keeping clean frames 1:1.";
  } else if (telemetry.anovaGrid) {
    recommendedMode = "cadence";
    const g = telemetry.anovaGrid;
    headline = `Subtle mod-${g.period} pacing wobble (${Math.round(g.amplitude * 100)}% amp, F=${g.fStat})${cutSuffix}${vfrSuffix}`;
    detail =
      "No hard duplicates or 2× drops, but steps alternate long/short in strict phase. Switch to Cadence smooth or lower sensitivity to even out the grid.";
  } else {
    recommendedMode = "drops";
    headline = `Clean cadence — no repair needed${cutSuffix}${anomalySuffix}${vfrSuffix}`;
    detail = telemetry.staticCamera
      ? "Locked-off / low-motion shot — motion is already even at default sensitivity."
      : "Motion looks even at 2.60 sensitivity — clip is already clean (lower sensitivity only if you visually spot a subtle hitch).";
  }

  return {
    recommendedMode,
    headline,
    detail,
    inferredPeriod,
    counts,
    vfr,
    telemetry,
  };
}
