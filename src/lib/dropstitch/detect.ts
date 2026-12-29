import { downsampleLuma2x, pairFadeRatio, pairFlowPyramidP75 } from "./luma";
import type {
  DetectOptions,
  DetectResult,
  FreezeRun,
  JumpMarker,
  RepeatKind,
  ScanPreset,
  SceneCut,
} from "./types";

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(s.length - 1, Math.floor((s.length - 1) * p)));
  return s[idx]!;
}

export function pairMad(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / n;
}

export function scorePairs(lumas: Uint8Array[]): number[] {
  const scores: number[] = [];
  for (let i = 0; i < lumas.length - 1; i++) {
    scores.push(pairMad(lumas[i]!, lumas[i + 1]!));
  }
  return scores;
}

function inferLumaDims(len: number): { w: number; h: number } {
  if (len % 160 === 0) return { w: 160, h: Math.max(1, len / 160) };
  if (len % 96 === 0) return { w: 96, h: Math.max(1, len / 96) };
  const w = Math.max(2, Math.round(Math.sqrt(len)));
  return { w, h: Math.max(2, Math.floor(len / w)) };
}

/**
 * Coarse 2×2 box-averaged pair MADs (e.g. 80×45 from 160×90).
 * Keeps fast-motion jumps in the linear regime (avoids MAD saturation on large displacement)
 * and averages out high-frequency film / Topaz grain when scanning for duplicate freezes.
 */
export function scorePairsCoarse(lumas: Uint8Array[]): number[] {
  if (lumas.length < 2) return [];
  const len = lumas[0]!.length;
  const { w, h } = inferLumaDims(len);
  if (w < 8 || h < 8) return scorePairs(lumas);
  const coarse = lumas.map((f) => downsampleLuma2x(f, w, h).data);
  return scorePairs(coarse);
}

/** Per-pair fade/flash ratio |mean(b-a)| / mean(|b-a|): >=0.55 means exposure fade, not motion. */
export function fadeRatios(lumas: Uint8Array[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < lumas.length - 1; i++) {
    out.push(pairFadeRatio(lumas[i]!, lumas[i + 1]!));
  }
  return out;
}

export function robustZ(scores: number[]): { z: number[]; med: number } {
  const med = median(scores);
  const abs = scores.map((s) => Math.abs(s - med));
  const mad = median(abs) || 1e-6;
  const scale = 1.4826 * mad;
  return {
    med,
    z: scores.map((s) => (s - med) / (scale || 1e-6)),
  };
}

/**
 * Rolling local robust Z-score: catches dropped frames during slower sections of clips
 * that also contain fast motion (where global Z would go negative and miss every skip).
 * Ignores quiet freeze pairs inside the window so nearby freezes never distort baseline scale.
 */
export function localRobustZ(
  scores: number[],
  radius = 16,
  exclude?: Set<number>,
): number[] {
  const globalMed = median(scores);
  const floorScale = Math.max(globalMed * 0.04, 0.15);
  const freezeFloor = globalMed * 0.25;
  return scores.map((s, i) => {
    const win: number[] = [];
    for (let j = Math.max(0, i - radius); j <= Math.min(scores.length - 1, i + radius); j++) {
      if (j === i || exclude?.has(j)) continue;
      win.push(scores[j]!);
    }
    if (win.length < 3) return 0;
    const moving = win.filter((v) => v > freezeFloor);
    const baseWin = moving.length >= 3 ? moving : win;
    const med = median(baseWin);
    const abs = baseWin.map((v) => Math.abs(v - med));
    const mad = median(abs);
    const scale = Math.max(1.4826 * mad, floorScale);
    return (s - med) / scale;
  });
}

/**
 * Local median around index i (excluding self, optional cut boundaries, and neighboring
 * frozen pairs so a nearby duplicate hold never drags the baseline down and spawns false drops).
 */
export function localMedians(
  scores: number[],
  radius = 5,
  exclude?: Set<number>,
  ignoreQuiet = true,
): number[] {
  const globalMed = median(scores);
  const quietGate = globalMed * 0.25;
  return scores.map((_, i) => {
    const win: number[] = [];
    for (let j = Math.max(0, i - radius); j <= Math.min(scores.length - 1, i + radius); j++) {
      if (j === i) continue;
      if (exclude?.has(j)) continue;
      win.push(scores[j]!);
    }
    if (!win.length) return 1e-6;
    if (ignoreQuiet && globalMed > 0.35) {
      const moving = win.filter((v) => v > quietGate);
      if (moving.length >= 3) return median(moving) || 1e-6;
    }
    return median(win) || 1e-6;
  });
}

/** Contrast of this pair vs nearby pairs (excludes self & cuts). */
export function localRatio(
  scores: number[],
  radius = 5,
  exclude?: Set<number>,
  ignoreQuiet = true,
): number[] {
  const meds = localMedians(scores, radius, exclude, ignoreQuiet);
  return scores.map((s, i) => s / (meds[i] || 1e-6));
}

const lumaHistCache = new WeakMap<Uint8Array, Float32Array>();
const rgbHistCache = new WeakMap<ImageData, Float32Array>();
const sceneCutsCache = new WeakMap<Uint8Array[], { thumbs?: ImageData[]; cuts: SceneCut[] }>();

function lumaHist16(frame: Uint8Array): Float32Array {
  const hit = lumaHistCache.get(frame);
  if (hit) return hit;
  const h = new Float32Array(16);
  const n = frame.length;
  if (!n) return h;
  for (let i = 0; i < n; i++) h[frame[i]! >> 4]! += 1;
  const inv = 1 / n;
  for (let b = 0; b < 16; b++) h[b]! *= inv;
  lumaHistCache.set(frame, h);
  return h;
}

function histL1(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum;
}

function rgbHist24(img: ImageData): Float32Array {
  const hit = rgbHistCache.get(img);
  if (hit) return hit;
  const h = new Float32Array(24);
  const d = img.data;
  const step = d.length > 48000 ? 16 : 4;
  let samples = 0;
  for (let i = 0; i < d.length; i += step) {
    h[d[i]! >> 5]! += 1;
    h[8 + (d[i + 1]! >> 5)]! += 1;
    h[16 + (d[i + 2]! >> 5)]! += 1;
    samples++;
  }
  if (!samples) return h;
  const inv = 1 / (samples * 3);
  for (let b = 0; b < 24; b++) h[b]! *= inv;
  rgbHistCache.set(img, h);
  return h;
}

function pairNcc(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 1;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= n;
  mb /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i]! - ma;
    const xb = b[i]! - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  if (denom < 1e-6) return da < 1e-6 && db < 1e-6 ? 1 : 0;
  return num / denom;
}

/**
 * Separate hard scene cuts from dropped frames / camera motion.
 * Verified on continuous fast-motion Seedance & Wan footage (max histL1 <= 0.07, min NCC >= 0.71)
 * vs real hard cuts (large histogram shift and/or structural NCC collapse).
 */
export function detectSceneCuts(
  lumas: Uint8Array[],
  scores?: number[],
  thumbs?: ImageData[],
): SceneCut[] {
  const cached = sceneCutsCache.get(lumas);
  if (cached && cached.thumbs === thumbs && !scores) {
    return cached.cuts;
  }
  const s = scores ?? scorePairs(lumas);
  if (s.length < 2) return [];
  const ratio = localRatio(s, 6);
  const hists = lumas.map(lumaHist16);
  const rgbHists = thumbs && thumbs.length === lumas.length ? thumbs.map(rgbHist24) : null;
  const cuts: SceneCut[] = [];

  for (let i = 0; i < s.length; i++) {
    const mad = s[i]!;
    const r = ratio[i]!;
    if (mad < 14 && r < 2.2) continue;

    const hl1 = histL1(hists[i]!, hists[i + 1]!);
    const ncc = pairNcc(lumas[i]!, lumas[i + 1]!);
    const rgbL1 = rgbHists ? histL1(rgbHists[i]!, rgbHists[i + 1]!) : undefined;

    const strongJump = mad >= 16 && r >= 2.0;
    const lumaBreak =
      (hl1 >= 0.42 && ncc <= 0.5) ||
      (ncc <= 0.22 && mad >= 22) ||
      (hl1 >= 0.68 && mad >= 16);
    const colorBreak = rgbL1 != null && rgbL1 >= 0.52 && ncc <= 0.55;
    const extremeBreak = hl1 >= 0.85 && ncc <= 0.28 && mad >= 14;

    if ((strongJump && (lumaBreak || colorBreak)) || extremeBreak) {
      cuts.push({ afterIndex: i, mad, histL1: hl1, ncc, rgbHistL1: rgbL1 });
    }
  }
  if (!scores) {
    sceneCutsCache.set(lumas, { thumbs, cuts });
  }
  return cuts;
}

function phaseMean(scores: number[], period: number, phase: number): { mean: number; n: number } {
  let s = 0;
  let n = 0;
  for (let i = phase; i < scores.length; i += period) {
    s += scores[i]!;
    n++;
  }
  return { mean: n ? s / n : 0, n };
}

function bestPhase(scores: number[], period: number): { phase: number; mean: number; n: number } {
  let phase = 0;
  let mean = -1;
  let n = 0;
  for (let ph = 0; ph < period; ph++) {
    const r = phaseMean(scores, period, ph);
    if (r.n >= 2 && r.mean > mean) {
      mean = r.mean;
      phase = ph;
      n = r.n;
    }
  }
  return { phase, mean, n };
}

export function isPeak(values: number[], i: number): boolean {
  const v = values[i]!;
  const l = i === 0 ? -Infinity : values[i - 1]!;
  const r = i === values.length - 1 ? -Infinity : values[i + 1]!;
  return v >= l && v >= r;
}

/**
 * Infer periodic hitch cadence across p = 3..48 (covers Wan/Kling/Seedance mod-4/5 AI chunking
 * as well as 12/24/40f drop cadences, including clips with mixed speed, phase shifts, or 1 missed beat).
 */
export function inferCadence(
  scores: number[],
  cutSet?: Set<number>,
): { period: number; phase: number; phaseShifting: boolean } | null {
  if (scores.length < 12) return null;
  const ratio = localRatio(scores, 6, cutSet);
  const lz = localRobustZ(scores, 16, cutSet);

  const findLagMode = (peaks: number[]) => {
    if (peaks.length < 4) return null;
    const lagCounts = new Map<number, number>();
    let totalShort = 0;
    for (let k = 1; k < peaks.length; k++) {
      const lag = peaks[k]! - peaks[k - 1]!;
      if (lag >= 3 && lag <= 48) {
        lagCounts.set(lag, (lagCounts.get(lag) ?? 0) + 1);
        totalShort++;
      }
    }
    // Bridge 1 missed beat (e.g. gap 2*p when one beat landed on a momentary pause)
    for (const [lag, cnt] of [...lagCounts.entries()]) {
      if (lag % 2 === 0 && lag >= 6) {
        const half = lag / 2;
        const halfCnt = lagCounts.get(half) ?? 0;
        if (halfCnt >= 2 && halfCnt >= cnt) {
          lagCounts.set(half, halfCnt + cnt);
        }
      }
    }
    if (totalShort < 3) return null;
    let bestLag = 0;
    let bestCount = 0;
    for (const [lag, count] of lagCounts) {
      if (count > bestCount || (count === bestCount && lag < bestLag)) {
        bestLag = lag;
        bestCount = count;
      }
    }
    if (bestCount >= 3 && bestCount / totalShort >= 0.48) {
      const phaseVotes = new Map<number, number>();
      for (const p of peaks) {
        const ph = p % bestLag;
        phaseVotes.set(ph, (phaseVotes.get(ph) ?? 0) + 1);
      }
      let domPhase = 0;
      let domVotes = 0;
      for (const [ph, v] of phaseVotes) {
        if (v > domVotes) {
          domVotes = v;
          domPhase = ph;
        }
      }
      const offPhase = peaks.length - domVotes;
      const phaseShifting = domVotes / peaks.length < 0.85 && offPhase >= 2;
      return { period: bestLag, phase: domPhase, phaseShifting };
    }
    return null;
  };

  // 1a) Strong peak lag mode first (isolates clean 24f/40f drops even in noisy mixed-speed clips)
  const strongPeaks: number[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet?.has(i)) continue;
    if (ratio[i]! >= 1.38 && lz[i]! >= 2.0 && isPeak(scores, i)) strongPeaks.push(i);
  }
  const strongMatch = findLagMode(strongPeaks);
  if (strongMatch) return strongMatch;

  // 1b) Standard peak lag mode (catches mod-4/5 AI pulsation even when phase shifts across segments)
  const peaks: number[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet?.has(i)) continue;
    if (ratio[i]! >= 1.28 && isPeak(scores, i)) peaks.push(i);
  }
  const stdMatch = findLagMode(peaks);
  if (stdMatch) return stdMatch;

  // 2) Global phase contrast fallback (for regular single-phase cadences p = 4..48)
  const cleanScores = cutSet?.size
    ? scores.map((v, i) => (cutSet.has(i) ? median(scores) : v))
    : scores;
  const global = cleanScores.reduce((a, b) => a + b, 0) / cleanScores.length || 1e-6;
  const candidates: { period: number; phase: number; contrast: number; n: number }[] = [];
  for (let p = 4; p <= 48; p++) {
    const { phase, mean, n } = bestPhase(cleanScores, p);
    if (n < 2) continue;
    const contrast = mean / global;
    const minContrast = p <= 6 ? 1.24 : 1.28;
    if (contrast >= minContrast) candidates.push({ period: p, phase, contrast, n });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const ra = a.contrast * Math.sqrt(a.n);
    const rb = b.contrast * Math.sqrt(b.n);
    return rb - ra || a.period - b.period;
  });
  const top = candidates[0]!;
  for (const c of candidates) {
    if (c.period < top.period && top.period % c.period === 0 && c.contrast >= top.contrast * 0.9) {
      return { period: c.period, phase: c.phase, phaseShifting: false };
    }
  }
  return { period: top.period, phase: top.phase, phaseShifting: false };
}

function inferLumaWidth(len: number): number {
  if (len % 160 === 0) return 160;
  if (len % 96 === 0) return 96;
  const s = Math.round(Math.sqrt(len));
  return Math.max(1, s);
}

/** Per-pair max of 8×8 tile MADs — catches a skip in one region when global luma barely moves. */
export function tileMaxScores(
  lumas: Uint8Array[],
  width = inferLumaWidth(lumas[0]?.length ?? 0),
): number[] {
  if (lumas.length < 2) return [];
  const height = Math.max(1, Math.floor(lumas[0]!.length / width));
  const tx = 8;
  const ty = 8;
  const tw = Math.max(1, Math.floor(width / tx));
  const th = Math.max(1, Math.floor(height / ty));
  const out: number[] = [];
  for (let i = 0; i < lumas.length - 1; i++) {
    const a = lumas[i]!;
    const b = lumas[i + 1]!;
    let best = 0;
    for (let gy = 0; gy < ty; gy++) {
      for (let gx = 0; gx < tx; gx++) {
        let sum = 0;
        let n = 0;
        const x0 = gx * tw;
        const y0 = gy * th;
        for (let y = y0; y < Math.min(y0 + th, height); y++) {
          const row = y * width;
          for (let x = x0; x < Math.min(x0 + tw, width); x++) {
            sum += Math.abs((a[row + x] ?? 0) - (b[row + x] ?? 0));
            n++;
          }
        }
        const mad = n ? sum / n : 0;
        if (mad > best) best = mad;
      }
    }
    out.push(best);
  }
  return out;
}

function accelScores(scores: number[]): number[] {
  return scores.map((s, i) => {
    const l = scores[i - 1] ?? s;
    const r = scores[i + 1] ?? s;
    return Math.abs(s - 0.5 * (l + r));
  });
}

export function pruneClose(markers: JumpMarker[], minSep: number): JumpMarker[] {
  const pruned: JumpMarker[] = [];
  for (const m of markers) {
    const prev = pruned[pruned.length - 1];
    if (prev && m.afterIndex - prev.afterIndex < minSep) {
      if (m.score > prev.score) pruned[pruned.length - 1] = m;
    } else {
      pruned.push(m);
    }
  }
  return pruned;
}

function resolvePeriod(
  scores: number[],
  options: DetectOptions,
  inferred: { period: number; phase: number; phaseShifting: boolean } | null,
): { period: number | null; phase: number; phaseShifting: boolean } {
  let period: number | null = null;
  let phase = 0;
  let phaseShifting = false;
  if (options.cadence === "auto") {
    if (inferred) {
      period = inferred.period;
      phase = inferred.phase;
      phaseShifting = inferred.phaseShifting;
    }
  } else if (options.cadence === "3") period = 3;
  else if (options.cadence === "4") period = 4;
  else if (options.cadence === "5") period = 5;
  else if (options.cadence === "6") period = 6;
  else if (options.cadence === "12") period = 12;
  else if (options.cadence === "24") period = 24;
  else if (options.cadence === "40") period = 40;
  else if (options.cadence === "custom") period = Math.max(2, options.customPeriod);
  if (period && options.cadence !== "auto") phase = bestPhase(scores, period).phase;
  if (options.cadence === "off") return { period: null, phase: 0, phaseShifting: false };
  return { period, phase, phaseShifting };
}

function estimateMultiDropCount(ratioVal: number): number | undefined {
  if (ratioVal >= 2.55) {
    return Math.max(2, Math.min(4, Math.round(ratioVal) - 1));
  }
  return undefined;
}

/**
 * On fast camera motion (e.g. >= 1.2 px/frame @ 160×90), luma MAD saturates sub-linearly so a
 * 2-frame double drop (3× physical jump) can read only ~1.7–2.1× on MAD and get only 1 midframe.
 * Running the 2-level pyramid optical flow ONLY on detected drop markers (<3 ms total) recovers
 * exact missing-frame count when surrounding motion is steady (zero false inflation on mod-4/5).
 */
function refineMultiDropOverrides(
  lumas: Uint8Array[],
  markers: JumpMarker[],
  cutSet: Set<number>,
  period: number | null,
): JumpMarker[] {
  if (!markers.length || lumas.length < 6) return markers;
  // Periodic mod-3..6 beats are AI chunking pulsation, not isolated multi-frame dropouts
  if (period != null && period >= 3 && period <= 6) return markers;

  const { w } = inferLumaDims(lumas[0]!.length);
  const dropSet = new Set(markers.map((m) => m.afterIndex));
  const flowCache = new Map<number, number>();
  const flowAt = (k: number) => {
    const hit = flowCache.get(k);
    if (hit !== undefined) return hit;
    const v = pairFlowPyramidP75(lumas[k]!, lumas[k + 1]!, w);
    flowCache.set(k, v);
    return v;
  };

  return markers.map((m) => {
    if (m.midCountOverride != null) return m;
    const idx = m.afterIndex;
    if (idx < 0 || idx >= lumas.length - 1 || cutSet.has(idx)) return m;

    const neigh: number[] = [];
    for (const d of [-3, -2, -1, 1, 2, 3]) {
      const k = idx + d;
      if (k < 0 || k >= lumas.length - 1) continue;
      if (cutSet.has(k) || dropSet.has(k)) continue;
      const v = flowAt(k);
      if (v > 0.05) neigh.push(v);
    }
    if (neigh.length < 3) return m;
    const medF = median(neigh);
    if (medF < 1.2) return m; // Slow motion: MAD is already linear and accurate

    const minF = Math.min(...neigh);
    const maxF = Math.max(...neigh);
    if (minF / medF < 0.65 || maxF / medF > 1.45) return m; // Require steady non-stalled motion

    const fCenter = flowAt(idx);
    const fRatio = fCenter / medF;
    const est = estimateMultiDropCount(fRatio);
    return est ? { ...m, midCountOverride: est } : m;
  });
}

function detectHybrid(
  scores: number[],
  z: number[],
  ratio: number[],
  coarseRatio: number[],
  fades: number[],
  period: number | null,
  phase: number,
  phaseShifting: boolean,
  options: DetectOptions,
  cutSet: Set<number>,
): JumpMarker[] {
  const zCut = Math.max(0.15, options.threshold);
  const zCadence = Math.max(0.12, options.threshold * 0.45);
  const ratioCut = Math.max(1.015, 1.02 + (options.threshold - 0.25) * 0.234);
  const needPeak = options.threshold >= 1;
  const cadenceRatio = Math.max(1.04, 1.02 + options.threshold * 0.04);
  const minSep = options.threshold < 1 ? 2 : 3;
  const useGridPhase = period != null && !phaseShifting;
  const markers: JumpMarker[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet.has(i)) continue;
    // Skip pure exposure fades/flashes (all pixels shifting uniformly in brightness, not motion skip)
    const isFade = (fades[i] ?? 0) >= 0.58 && (ratio[i] ?? 1) < 2.4;
    if (isFade) continue;

    // Two-scale motion ratio: coarse 80×45 avoids fine-scale MAD saturation on fast subjects
    const rFine = ratio[i]!;
    const rCoarse = coarseRatio[i] ?? rFine;
    const effRatio = Math.max(rFine, rCoarse * 0.96);

    const aligned = useGridPhase && (i - phase) % period === 0;
    const peak = isPeak(ratio, i) || isPeak(z, i) || isPeak(coarseRatio, i);
    const strong = z[i]! >= zCut && effRatio >= ratioCut && (!needPeak || peak);
    const cadenceHit = aligned && z[i]! >= zCadence && effRatio >= cadenceRatio;
    if (strong || cadenceHit) {
      markers.push({
        afterIndex: i,
        score: Math.max(z[i]!, effRatio),
        cadenceAligned: aligned,
        kind: "drop",
        midCountOverride: estimateMultiDropCount(Math.max(rFine, rCoarse)),
      });
    }
  }
  return pruneClose(markers, minSep);
}

function detectCadenceFirst(
  scores: number[],
  z: number[],
  ratio: number[],
  coarseRatio: number[],
  period: number | null,
  phase: number,
  options: DetectOptions,
  cutSet: Set<number>,
): JumpMarker[] {
  const zCut = Math.max(0.15, options.threshold);
  const ratioCut = Math.max(1.015, 1.02 + (options.threshold - 0.25) * 0.234);
  const markers: JumpMarker[] = [];
  if (period) {
    for (let i = phase; i < scores.length; i += period) {
      if (i < 1 || i > scores.length - 2 || cutSet.has(i)) continue;
      markers.push({
        afterIndex: i,
        score: Math.max(z[i]!, ratio[i]!),
        cadenceAligned: true,
        kind: "drop",
      });
    }
  }
  const extras: JumpMarker[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet.has(i)) continue;
    const aligned = period != null && (i - phase) % period === 0;
    if (aligned) continue;
    const effRatio = Math.max(ratio[i]!, (coarseRatio[i] ?? ratio[i]!) * 0.96);
    if (
      z[i]! >= Math.max(2.2, zCut * 1.6) &&
      effRatio >= ratioCut &&
      (isPeak(ratio, i) || isPeak(z, i))
    ) {
      extras.push({
        afterIndex: i,
        score: Math.max(z[i]!, effRatio),
        cadenceAligned: false,
        kind: "drop",
        midCountOverride: estimateMultiDropCount(effRatio),
      });
    }
  }
  const merged = [...markers, ...extras].sort((a, b) => a.afterIndex - b.afterIndex);
  return pruneClose(merged, period ? Math.min(3, Math.max(2, Math.floor(period / 4))) : 3);
}

function detectStrict(
  scores: number[],
  z: number[],
  ratio: number[],
  coarseRatio: number[],
  period: number | null,
  phase: number,
  options: DetectOptions,
  cutSet: Set<number>,
): JumpMarker[] {
  const zCut = Math.max(0.15, options.threshold) * 1.35;
  const ratioCut = Math.max(1.05, 1.02 + (options.threshold - 0.25) * 0.234) * 1.12;
  const markers: JumpMarker[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet.has(i)) continue;
    const aligned = period != null && (i - phase) % period === 0;
    const peak = isPeak(ratio, i) || isPeak(z, i) || isPeak(coarseRatio, i);
    if (!peak) continue;
    const effRatio = Math.max(ratio[i]!, (coarseRatio[i] ?? ratio[i]!) * 0.96);
    if (z[i]! >= zCut && effRatio >= ratioCut) {
      markers.push({
        afterIndex: i,
        score: Math.max(z[i]!, effRatio),
        cadenceAligned: aligned,
        kind: "drop",
        midCountOverride: estimateMultiDropCount(effRatio),
      });
    }
  }
  return pruneClose(markers, 4);
}

function detectVote(
  lumas: Uint8Array[],
  scores: number[],
  z: number[],
  ratio: number[],
  period: number | null,
  phase: number,
  phaseShifting: boolean,
  options: DetectOptions,
  cutSet: Set<number>,
): JumpMarker[] {
  const zCut = Math.max(0.15, options.threshold);
  const zCadence = Math.max(0.12, options.threshold * 0.45);
  const { z: zT } = robustZ(tileMaxScores(lumas));
  const { z: zA } = robustZ(accelScores(scores));
  const useGridPhase = period != null && !phaseShifting;
  const markers: JumpMarker[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (cutSet.has(i)) continue;
    const aligned = useGridPhase && (i - phase) % period === 0;
    let votes = 0;
    if (z[i]! >= zCut && (isPeak(z, i) || isPeak(ratio, i))) votes++;
    if (zT[i]! >= zCut && isPeak(zT, i)) votes++;
    if (zA[i]! >= zCut && isPeak(zA, i)) votes++;
    if (aligned && (z[i]! >= zCadence || zT[i]! >= zCadence)) votes++;
    if (votes >= 2) {
      markers.push({
        afterIndex: i,
        score: Math.max(z[i]!, zT[i]!, zA[i]!, ratio[i]!),
        cadenceAligned: aligned,
        kind: "drop",
      });
    }
  }
  return pruneClose(markers, 3);
}

export function detectJumps(
  lumas: Uint8Array[],
  options: DetectOptions,
  thumbs?: ImageData[],
): DetectResult {
  const scores = scorePairs(lumas);
  if (scores.length === 0) {
    return {
      scores,
      median: 0,
      markers: [],
      sceneCuts: [],
      inferredPeriod: null,
      frameCount: lumas.length,
    };
  }
  const sceneCuts = detectSceneCuts(lumas, scores, thumbs);
  const cutSet =
    options.skipSceneCuts === false
      ? new Set<number>()
      : new Set(sceneCuts.map((c) => c.afterIndex));

  const coarse = scorePairsCoarse(lumas);
  const fades = fadeRatios(lumas);

  const { z: globalZ, med } = robustZ(scores);
  const localZ = localRobustZ(scores, 16, cutSet);
  const coarseLocalZ = localRobustZ(coarse, 16, cutSet);
  // Combine global, fine local, and coarse local Z so fast-motion MAD saturation never hides skips.
  const effZ = globalZ.map((gz, i) => Math.max(gz, localZ[i]!, coarseLocalZ[i]! * 0.94));

  const ratio = localRatio(scores, 5, cutSet);
  const coarseRatio = localRatio(coarse, 5, cutSet);
  const inferred = inferCadence(scores, cutSet);
  const { period, phase, phaseShifting } = resolvePeriod(scores, options, inferred);
  const preset: ScanPreset = options.preset ?? "hybrid";

  let markers: JumpMarker[];
  if (preset === "cadence") {
    markers = detectCadenceFirst(scores, effZ, ratio, coarseRatio, period, phase, options, cutSet);
  } else if (preset === "strict") {
    markers = detectStrict(scores, effZ, ratio, coarseRatio, period, phase, options, cutSet);
  } else if (preset === "vote") {
    markers = detectVote(
      lumas,
      scores,
      effZ,
      ratio,
      period,
      phase,
      phaseShifting,
      options,
      cutSet,
    );
  } else {
    markers = detectHybrid(
      scores,
      effZ,
      ratio,
      coarseRatio,
      fades,
      period,
      phase,
      phaseShifting,
      options,
      cutSet,
    );
  }

  markers = refineMultiDropOverrides(lumas, markers, cutSet, inferred?.period ?? period);

  return {
    scores,
    median: med,
    markers,
    sceneCuts,
    inferredPeriod: inferred?.period ?? null,
    frameCount: lumas.length,
  };
}

/**
 * Group duplicate frame indices into contiguous runs and optionally classify each run into:
 * - "held": k frozen copies followed by ~2x exit catch-up (replace k frames in place)
 * - "held-drop": k frozen copies followed by >2x exit jump (more frames lost than held)
 * - "inserted": extra duplicate copy followed by normal ~1x motion (safe to remove cleanly)
 */
export function extrasToRuns(
  extras: number[],
  frameCount: number,
  cutSet?: Set<number>,
  scores?: number[],
): FreezeRun[] {
  if (!extras.length || frameCount < 2) return [];
  const sorted = [...new Set(extras.filter((i) => i > 0 && i < frameCount))].sort((a, b) => a - b);
  const runs: FreezeRun[] = [];
  const lmeds = scores?.length ? localMedians(scores, 6, cutSet, true) : null;

  let start = 0;
  for (let i = 1; i <= sorted.length; i++) {
    const contiguous =
      i < sorted.length &&
      sorted[i] === sorted[i - 1]! + 1 &&
      !cutSet?.has(sorted[i - 1]!);
    if (contiguous) continue;
    const pack = sorted.slice(start, i);
    const keep = pack[0]! - 1;
    const last = pack[pack.length - 1]!;
    const next = Math.min(frameCount - 1, last + 1);
    const crossesCut = cutSet?.has(keep) || cutSet?.has(last);
    if (!crossesCut && keep >= 0 && next > keep && !pack.includes(next)) {
      let kind: RepeatKind | undefined;
      let lostFrames: number | undefined;
      if (scores && lmeds && last < scores.length) {
        const exitStep = scores[last] ?? 0;
        const base = lmeds[keep] || lmeds[last] || 1e-6;
        const r = exitStep / base;
        const k = pack.length;
        const lost = r >= 1.38 ? Math.max(0, Math.round(r) - 1) : 0;
        lostFrames = lost;
        if (lost === 0) kind = "inserted";
        else if (lost > k) kind = "held-drop";
        else kind = "held";
      }
      runs.push({ keep, extras: pack, next, kind, lostFrames });
    }
    start = i;
  }
  return runs;
}

/**
 * Detect frozen/duplicate holds with:
 * - fine-scale + tile-peak check,
 * - coarse 2×2-averaged check (recovers duplicates hidden under added film / Topaz grain),
 * - 1-frame codec-flicker bridge inside contiguous holds.
 */
export function detectFreezes(
  lumas: Uint8Array[],
  options: DetectOptions,
  thumbs?: ImageData[],
): DetectResult {
  const scores = scorePairs(lumas);
  if (scores.length === 0) {
    return {
      scores,
      median: 0,
      markers: [],
      sceneCuts: [],
      inferredPeriod: null,
      frameCount: lumas.length,
    };
  }
  const sceneCuts = detectSceneCuts(lumas, scores, thumbs);
  const cutSet =
    options.skipSceneCuts === false
      ? new Set<number>()
      : new Set(sceneCuts.map((c) => c.afterIndex));

  const coarse = scorePairsCoarse(lumas);
  const { z, med } = robustZ(scores);
  const { med: coarseMed } = robustZ(coarse);
  const ratio = localRatio(scores, 5, cutSet, true);
  const coarseRatio = localRatio(coarse, 5, cutSet, true);
  const tiles = tileMaxScores(lumas);
  const tileMed = median(tiles) || 1e-6;
  const zNeed = 0.35 + Math.max(0, options.threshold - 0.25) * 0.38;
  // Real duplicate holds drop sharply vs immediate neighbors (~0.28x at default t=2.6, up to 0.55x at t=0.25)
  const rNeed = Math.max(0.14, 0.55 - Math.max(0, options.threshold - 0.25) * 0.115);
  const tileCut = Math.max(
    1.2,
    tileMed * Math.max(0.18, 0.52 - Math.max(0, options.threshold - 0.25) * 0.1),
  );
  const flatCut = Math.max(0.35, Math.min(1.1, med * 0.15));
  const hardCut = Math.max(0.4, Math.min(1.2, med * 0.14));
  // Grain-added duplicates (e.g. Topaz grain) cancel under 2×2 downsampling while real motion stays strong
  const grainCoarseCut = Math.max(0.28, Math.min(0.85, coarseMed * 0.14));

  const dup = scores.map((s, i) => {
    if (cutSet.has(i)) return false;
    const quiet = z[i]! <= -zNeed && ratio[i]! <= rNeed;
    const flat = s <= flatCut && ratio[i]! <= Math.max(0.42, rNeed * 1.4);
    const stillTile = (tiles[i] ?? s) <= tileCut;
    const fineHit = stillTile && (quiet || flat);
    // Grain-resistant coarse freeze hit (requires sharp drop on 2×2 coarse luma even if fine grain is noisy)
    const cVal = coarse[i] ?? s;
    const cRat = coarseRatio[i] ?? ratio[i]!;
    const grainHit =
      coarseMed >= 1.2 &&
      cVal <= grainCoarseCut &&
      cRat <= Math.min(0.22, rNeed * 0.85) &&
      (tiles[i] ?? s) <= Math.max(tileCut * 1.35, tileMed * 0.45);
    return fineHit || grainHit;
  });

  // Codec-flicker merge: if two freeze pairs are separated by a single noisy low-motion frame, absorb it
  for (let i = 1; i < dup.length - 1; i++) {
    if (
      !dup[i] &&
      dup[i - 1] &&
      dup[i + 1] &&
      !cutSet.has(i) &&
      ratio[i]! <= 0.48 &&
      (coarseRatio[i] ?? ratio[i]!) <= 0.35
    ) {
      dup[i] = true;
    }
  }

  const markers: JumpMarker[] = [];
  let i = 0;
  while (i < dup.length) {
    if (!dup[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < dup.length && dup[j + 1] && !cutSet.has(j + 1)) j++;
    const exit = j + 1;
    const mean = scores.slice(i, j + 1).reduce((a, b) => a + b, 0) / (j - i + 1);
    const coarseMean = coarse.slice(i, j + 1).reduce((a, b) => a + b, 0) / (j - i + 1);
    const hard = mean <= hardCut || (coarseMed >= 1.2 && coarseMean <= grainCoarseCut);
    const spike =
      exit < scores.length &&
      !cutSet.has(exit) &&
      (z[exit]! >= Math.max(0.85, options.threshold * 0.35) || ratio[exit]! >= 1.22);
    if (hard || spike) {
      for (let e = i + 1; e <= j + 1; e++) {
        if (e < lumas.length) {
          markers.push({
            afterIndex: e,
            score: scores[e - 1] ?? 0,
            cadenceAligned: false,
            kind: "freeze",
          });
        }
      }
    }
    i = j + 1;
  }

  return {
    scores,
    median: med,
    markers,
    sceneCuts,
    inferredPeriod: null,
    frameCount: lumas.length,
  };
}

export function detectBoth(
  lumas: Uint8Array[],
  options: DetectOptions,
  thumbs?: ImageData[],
): DetectResult {
  const jumps = detectJumps(lumas, options, thumbs);
  const freezes = detectFreezes(lumas, options, thumbs);
  const cutSet =
    options.skipSceneCuts === false
      ? new Set<number>()
      : new Set(jumps.sceneCuts.map((c) => c.afterIndex));
  const runs = extrasToRuns(
    freezes.markers.map((m) => m.afterIndex),
    lumas.length,
    cutSet,
    jumps.scores,
  );
  const dropMarks = jumps.markers
    .filter((m) => !runs.some((r) => m.afterIndex >= r.keep && m.afterIndex < r.next))
    .map((m) => ({ ...m, kind: "drop" as const }));
  const markers = [...freezes.markers, ...dropMarks].sort((a, b) => {
    if (a.afterIndex !== b.afterIndex) return a.afterIndex - b.afterIndex;
    return a.kind === "freeze" ? -1 : 1;
  });
  return {
    scores: jumps.scores,
    median: jumps.median,
    markers,
    sceneCuts: jumps.sceneCuts,
    inferredPeriod: jumps.inferredPeriod,
    frameCount: lumas.length,
  };
}
