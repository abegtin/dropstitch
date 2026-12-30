import {
  detectSceneCuts,
  inferCadence,
  isPeak,
  localMedians,
  median,
  pruneClose,
  scorePairs,
} from "./detect";
import { computeFlatness, pairFlowPyramidP75 } from "./luma";
import type {
  AnovaGridResult,
  CadenceCell,
  CadenceSlot,
  CellNudge,
  DetectOptions,
  DetectResult,
  JumpMarker,
} from "./types";

/**
 * Surgical duration-locked cadence smoothing (mod-4 / mod-5 AI chunking, subtle ANOVA GRID wobble,
 * duration-locked SEAM drop spreading, and micro-stall + catch-up pulsation).
 *
 * Anchors every frame outside marked hitch cells 1-to-1 and re-spaces ONLY the interior frames of
 * each local hitch cell [start, end] uniformly along physical motion arc-length.
 */

const QUIET_RATIO_CUT = 0.8;
const SNAP_EPS = 0.08;
const EDGE_EPS = 0.05;
const MAX_RAMP_DU = 1.38;

function inferWidth(len: number): number {
  if (len % 160 === 0) return 160;
  if (len % 96 === 0) return 96;
  return Math.max(1, Math.round(Math.sqrt(len)));
}

/**
 * Centered moving average over one cadence period with reflected boundaries (Glide-style base_tempo).
 * Cancels periodic cadence modulation while tracking genuine camera acceleration / speed ramps.
 */
export function baseTempo(scores: number[], period = 4): number[] {
  const n = scores.length;
  if (n === 0) return [];
  if (n === 1) return [scores[0]! + 1e-3];
  const p = Math.max(2, Math.min(period, n));
  const half = Math.floor(p / 2) + 1;
  const reflectAt = (idx: number) => {
    let k = idx;
    for (let it = 0; it < 4; it++) {
      if (k < 0) k = -k;
      if (k >= n) k = 2 * n - 2 - k;
    }
    return scores[Math.max(0, Math.min(n - 1, k))]!;
  };
  const padded = new Float64Array(n + 2 * half);
  for (let i = 0; i < padded.length; i++) padded[i] = reflectAt(i - half);
  const cum = new Float64Array(padded.length + 1);
  for (let i = 0; i < padded.length; i++) cum[i + 1] = cum[i]! + padded[i]!;

  const box = (center: number, loOff: number, hiOff: number) => {
    const i = center + half;
    return (cum[i + hiOff + 1]! - cum[i + loOff]!) / (hiOff - loOff + 1);
  };

  const out: number[] = new Array(n);
  const h = Math.floor(p / 2);
  for (let c = 0; c < n; c++) {
    const v = p % 2 === 0 ? 0.5 * (box(c, -h, h - 1) + box(c, -h + 1, h)) : box(c, -h, h);
    out[c] = v + 1e-3;
  }
  return out;
}

export interface ShotSegment {
  start: number;
  end: number; // inclusive frame index
  isFreeze: boolean;
  isLimitedAnimation: boolean;
}

/**
 * Segment clip into independent shots split at hard scene cuts and deliberate long freeze holds (>=3f)
 * so per-shot cadence detection never cross-contaminates across cuts or intentional pauses.
 */
export function segmentShots(
  scores: number[],
  frameCount: number,
  cutSet?: Set<number>,
  lumas?: Uint8Array[],
): ShotSegment[] {
  if (frameCount < 2) return [{ start: 0, end: Math.max(0, frameCount - 1), isFreeze: false, isLimitedAnimation: false }];
  const med = median(scores);
  const exactDupCut = Math.max(0.18, Math.min(0.5, med * 0.08));

  const freezeBounds: [number, number][] = [];
  let i = 0;
  while (i < scores.length) {
    if (scores[i]! < exactDupCut && !cutSet?.has(i)) {
      let j = i;
      while (j < scores.length && scores[j]! < exactDupCut && !cutSet?.has(j)) j++;
      // >=3 consecutive frozen pairs = deliberate pause / title hold
      if (j - i >= 3) {
        freezeBounds.push([i, j]);
      }
      i = j;
    } else {
      i++;
    }
  }

  const cuts = new Set<number>([0, frameCount]);
  if (cutSet) {
    for (const c of cutSet) {
      if (c >= 0 && c + 1 < frameCount) cuts.add(c + 1);
    }
  }
  for (const [fs, fe] of freezeBounds) {
    cuts.add(fs);
    cuts.add(Math.min(frameCount, fe + 1));
  }

  const bounds = [...cuts].sort((a, b) => a - b);
  const shots: ShotSegment[] = [];
  for (let b = 0; b < bounds.length - 1; b++) {
    const s = bounds[b]!;
    const e = bounds[b + 1]! - 1;
    if (e < s) continue;
    const isFreeze = freezeBounds.some(([fs, fe]) => s >= fs && e <= fe);
    const isLimitedAnimation = !isFreeze && isLimitedAnimationShot(scores, s, e, lumas);
    shots.push({ start: s, end: e, isFreeze, isLimitedAnimation });
  }
  return shots;
}

/**
 * Detect stylized limited animation (drawn anime on 2s/3s) so Cadence Smooth does not smear
 * intentional artistic frame stepping.
 */
export function isLimitedAnimationShot(
  scores: number[],
  start: number,
  end: number,
  lumas?: Uint8Array[],
): boolean {
  const len = end - start;
  if (len < 10) return false;
  const seg = scores.slice(start, end);
  const med = median(seg);
  if (med < 0.15) return false;
  const dupCut = Math.max(0.25, Math.min(0.6, med * 0.12));

  let heldCount = 0;
  const runDurs: number[] = [];
  let cur = 1;
  for (let i = start; i < end; i++) {
    if ((scores[i] ?? 0) < dupCut) {
      heldCount++;
      cur++;
    } else {
      runDurs.push(cur);
      cur = 1;
    }
  }
  const heldFrac = heldCount / len;
  if (heldFrac < 0.3) return false;

  // Check spatial flatness when lumas are provided (drawn/flat-shaded art has flatness >= 0.55)
  let meanFlat = 0;
  if (lumas && lumas.length > end) {
    const w = inferWidth(lumas[0]!.length);
    const h = Math.max(1, Math.floor(lumas[0]!.length / w));
    let sum = 0;
    let cnt = 0;
    const stride = Math.max(1, Math.floor(len / 12));
    for (let k = start; k <= end; k += stride) {
      sum += computeFlatness(lumas[k]!, w, h);
      cnt++;
    }
    meanFlat = cnt ? sum / cnt : 0;
  }

  if (meanFlat >= 0.55 && heldFrac >= 0.3) return true;
  if (runDurs.length >= 4 && meanFlat >= 0.48) {
    const regular = runDurs.slice(1).filter((d) => d >= 2 && d <= 4).length;
    if (regular / Math.max(1, runDurs.length - 1) >= 0.72) return true;
  }
  return false;
}

/**
 * One-Way ANOVA GRID wobble detector (inspired by Even-frames v3.1):
 * Catches subtle periodic alternation (long step / short step by >=8% in strict phase mod 2, 3, or 4)
 * that leaves zero literal duplicates and zero 2× drop spikes yet reads visibly choppy.
 * Enforces an 8% amplitude floor so tiny natural wobble isn't traded for periodic texture softness.
 */
export function detectAnovaGrid(
  scores: number[],
  cutSet?: Set<number>,
): AnovaGridResult | null {
  if (scores.length < 16) return null;
  let best: AnovaGridResult | null = null;

  for (const period of [2, 3, 4]) {
    const tempo = baseTempo(scores, period);
    const groups: number[][] = Array.from({ length: period }, () => []);
    for (let i = 0; i < scores.length; i++) {
      if (cutSet?.has(i)) continue;
      if (tempo[i]! < 0.25) continue;
      const rel = scores[i]! / tempo[i]!;
      // Exclude extreme spikes/freezes from pure subtle-grid ANOVA
      if (rel < 0.2 || rel > 2.2) continue;
      groups[i % period]!.push(rel);
    }
    const counts = groups.map((g) => g.length);
    if (counts.some((c) => c < 4)) continue;
    const totalN = counts.reduce((a, b) => a + b, 0);
    if (totalN < period * 5) continue;

    const means = groups.map((g) => g.reduce((a, b) => a + b, 0) / g.length);
    const grandMean =
      groups.reduce((s, g) => s + g.reduce((a, b) => a + b, 0), 0) / totalN;
    if (grandMean <= 1e-6) continue;

    let ssBetween = 0;
    let ssWithin = 0;
    for (let p = 0; p < period; p++) {
      ssBetween += groups[p]!.length * (means[p]! - grandMean) ** 2;
      for (const v of groups[p]!) ssWithin += (v - means[p]!) ** 2;
    }
    const dfBetween = period - 1;
    const dfWithin = totalN - period;
    if (dfWithin < 4) continue;
    const msBetween = ssBetween / dfBetween;
    const msWithin = Math.max(1e-9, ssWithin / dfWithin);
    const fStat = msBetween / msWithin;

    // Phase-normalized advances (strictly average to 1.0 across phases -> zero cumulative drift)
    const phaseAvg = means.reduce((a, b) => a + b, 0) / period;
    const normPhases = means.map((m) => m / (phaseAvg || 1));
    const amp = (Math.max(...normPhases) - Math.min(...normPhases)) / 1.0;

    if (amp >= 0.08 && fStat >= 8.0) {
      if (!best || fStat > best.fStat * 1.15) {
        best = {
          period,
          amplitude: Number(amp.toFixed(4)),
          fStat: Number(fStat.toFixed(1)),
          phaseAdvances: normPhases.map((v) => Number(v.toFixed(4))),
        };
      }
    }
  }
  return best;
}

/**
 * Duration-locked SEAM drop spread:
 * Instead of inserting +1 frame (which shifts timeline & audio), smoothly spreads each isolated
 * dropped-frame lurch across ±radius neighboring frames inside a local cell [start, end]
 * pinned to clean original anchors on both ends.
 */
export function buildSeamCellsForDrops(
  scores: number[],
  dropIndices: number[],
  frameCount: number,
  cutSet?: Set<number>,
  lumas?: Uint8Array[],
  lumaWidth?: number,
  halfWidth = 4,
  midCounts?: Map<number, number>,
): CadenceCell[] {
  if (!dropIndices.length || scores.length < 3 || frameCount < 5) return [];
  const sorted = [...new Set(dropIndices)]
    .filter((i) => i >= 0 && i < scores.length && !cutSet?.has(i))
    .sort((a, b) => a - b);

  type RawSpan = { start: number; end: number; spikes: number[]; maxMid: number };
  const spans: RawSpan[] = [];

  for (const m of sorted) {
    const midN = Math.max(1, midCounts?.get(m) ?? 1);
    const hw = midN >= 2 ? Math.max(halfWidth, Math.min(6, halfWidth + midN - 1)) : halfWidth;
    let start = Math.max(0, m - hw);
    let end = Math.min(frameCount - 1, m + 1 + hw);
    if (cutSet?.size) {
      for (let p = m - 1; p >= start; p--) {
        if (cutSet.has(p)) {
          start = p + 1;
          break;
        }
      }
      for (let p = m + 1; p < end; p++) {
        if (cutSet.has(p)) {
          end = p;
          break;
        }
      }
    }
    if (end - start < 2) continue;
    const prev = spans[spans.length - 1];
    if (prev && start <= prev.end) {
      let cutInside = false;
      for (let p = prev.start; p < Math.max(prev.end, end); p++) {
        if (cutSet?.has(p)) {
          cutInside = true;
          break;
        }
      }
      const mergeLimit = Math.max(prev.maxMid, midN) >= 2 ? 16 : 12;
      if (!cutInside && Math.max(prev.end, end) - prev.start <= mergeLimit) {
        prev.end = Math.max(prev.end, end);
        prev.spikes.push(m);
        prev.maxMid = Math.max(prev.maxMid, midN);
      } else {
        const clamped = prev.end;
        if (end - clamped >= 2) spans.push({ start: clamped, end, spikes: [m], maxMid: midN });
      }
    } else {
      spans.push({ start, end, spikes: [m], maxMid: midN });
    }
  }

  const cells: CadenceCell[] = [];
  for (const sp of spans) {
    const span = sp.end - sp.start;
    // Enforce minimum physical step weight (midN + 1)x local baseline on marked drop pairs
    // so fast-motion luma MAD saturation never under-redistributes a skip and leaves a residual kick.
    const spikeMinMult = new Map<number, number>();
    for (const sIdx of sp.spikes) {
      const midN = Math.max(1, midCounts?.get(sIdx) ?? 1);
      spikeMinMult.set(sIdx, midN + 1);
    }
    const cum = cellArcSteps(scores, sp.start, sp.end, lumas, lumaWidth, spikeMinMult);
    const total = cum[span]!;
    if (total <= 1e-6) continue;
    const slots: CadenceSlot[] = [];
    for (let k = 1; k < span; k++) {
      const outIndex = sp.start + k;
      const targetFrac = (total * k) / span;
      const u = interpCellCoord(targetFrac, cum, sp.start);
      if (Math.abs(u - outIndex) < SNAP_EPS) continue;
      const base = Math.max(sp.start, Math.min(sp.end - 1, Math.floor(u)));
      const frac = Math.max(0, Math.min(1, u - base));
      if (frac < EDGE_EPS) {
        if (base !== outIndex) slots.push({ outIndex, a: base, b: base, t: 0, u: base });
      } else if (frac > 1 - EDGE_EPS) {
        const hi = Math.min(sp.end, base + 1);
        if (hi !== outIndex) slots.push({ outIndex, a: hi, b: hi, t: 0, u: hi });
      } else {
        slots.push({ outIndex, a: base, b: base + 1, t: frac, u });
      }
    }
    if (slots.length) {
      cells.push({ start: sp.start, end: sp.end, spikes: sp.spikes, slots });
    }
  }
  return cells;
}

/**
 * 2-level coarse-to-fine pyramid SSD subpixel block-matching displacement (p75 across textured blocks).
 * Handles both slow subpixel motion and fast multi-frame drops up to ±22 px @ 160×90 (~260 px @ 1080p)
 * without saturating like single-scale MAD or clamping at small search radii.
 */
export function pairFlowSsdP75(
  a: Uint8Array,
  b: Uint8Array,
  width = inferWidth(a.length),
): number {
  return pairFlowPyramidP75(a, b, width);
}

/**
 * Compute normalized cumulative arc-length inside a single cell [start, end].
 */
function cellArcSteps(
  scores: number[],
  start: number,
  end: number,
  lumas?: Uint8Array[],
  lumaWidth?: number,
  spikeMinMult?: Map<number, number>,
): Float64Array {
  const span = end - start;
  const madSteps = new Float64Array(span);
  let madSum = 0;
  for (let k = 0; k < span; k++) {
    const v = Math.max(0, scores[start + k] ?? 0);
    madSteps[k] = v;
    madSum += v;
  }

  let flowWeight = 0;
  const flowSteps = new Float64Array(span);
  let flowSum = 0;
  if (lumas && lumas.length > end) {
    for (let k = 0; k < span; k++) {
      const f = pairFlowSsdP75(lumas[start + k]!, lumas[start + k + 1]!, lumaWidth);
      flowSteps[k] = f;
      flowSum += f;
    }
    const avgFlow = flowSum / span;
    if (avgFlow > 0.12 && flowSum > 1e-6) {
      // Smoothly trust linear pyramid flow up to 85% on fast motion where raw MAD saturates
      const slowRamp = Math.min(0.5, ((avgFlow - 0.12) / (0.28 - 0.12)) * 0.5);
      const fastBoost = avgFlow > 1.0 ? Math.min(0.35, ((avgFlow - 1.0) / 1.5) * 0.35) : 0;
      flowWeight = slowRamp + fastBoost;
    }
  }

  const rawSteps = new Float64Array(span);
  for (let k = 0; k < span; k++) {
    const nm = madSum > 1e-9 ? madSteps[k]! / madSum : 1 / span;
    rawSteps[k] =
      flowWeight > 0
        ? (1 - flowWeight) * nm + flowWeight * (flowSteps[k]! / flowSum)
        : nm;
  }

  if (spikeMinMult && spikeMinMult.size > 0) {
    const nonSpike: number[] = [];
    for (let k = 0; k < span; k++) {
      if (!spikeMinMult.has(start + k) && rawSteps[k]! > 0) nonSpike.push(rawSteps[k]!);
    }
    const base = nonSpike.length ? median(nonSpike) : 1 / span;
    if (base > 1e-9) {
      for (let k = 0; k < span; k++) {
        const mult = spikeMinMult.get(start + k);
        if (mult && rawSteps[k]! < mult * base) {
          rawSteps[k] = mult * base;
        }
      }
    }
  }

  let total = 0;
  for (let k = 0; k < span; k++) total += rawSteps[k]!;
  const cum = new Float64Array(span + 1);
  for (let k = 0; k < span; k++) {
    cum[k + 1] = cum[k]! + (total > 1e-9 ? rawSteps[k]! / total : 1 / span);
  }
  return cum;
}

function interpCellCoord(targetFrac: number, cum: Float64Array, start: number): number {
  const span = cum.length - 1;
  if (targetFrac <= 0) return start;
  if (targetFrac >= cum[span]!) return start + span;
  let lo = 0;
  let hi = span;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= targetFrac) lo = mid;
    else hi = mid;
  }
  const s0 = cum[lo]!;
  const s1 = cum[lo + 1]!;
  const denom = s1 - s0;
  if (denom <= 1e-9) return start + lo;
  return start + lo + (targetFrac - s0) / denom;
}

/**
 * Build non-overlapping duration-locked cadence cells around marked spike pair indices.
 * Never crosses a detected scene cut, and includes a du speed-ramp guardrail on non-duplicate motion.
 */
export function buildCadenceCells(
  scores: number[],
  spikeIndices: number[],
  frameCount: number,
  cutSet?: Set<number>,
  lumas?: Uint8Array[],
  lumaWidth?: number,
  nudges?: Map<number, CellNudge>,
): CadenceCell[] {
  if (scores.length < 2 || !spikeIndices.length || frameCount < 3) return [];
  const lmeds = localMedians(scores, 6, cutSet, false);
  const sortedSpikes = [...new Set(spikeIndices)]
    .filter((i) => i >= 0 && i < scores.length && !cutSet?.has(i))
    .sort((a, b) => a - b);

  type RawCell = { start: number; end: number; spikes: number[] };
  const raw: RawCell[] = [];
  const spikeSet = new Set(sortedSpikes);

  for (let si = 0; si < sortedSpikes.length; si++) {
    const m = sortedSpikes[si]!;
    const prevEnd = raw.length ? raw[raw.length - 1]!.end : 0;
    const nextSpike = si + 1 < sortedSpikes.length ? sortedSpikes[si + 1]! : Infinity;
    const lm = lmeds[m] || 1e-6;
    const quietCut = lm * QUIET_RATIO_CUT;

    let lQuiet = 0;
    for (let k = 1; k <= 2; k++) {
      const idx = m - k;
      if (idx >= prevEnd && !cutSet?.has(idx) && !spikeSet.has(idx) && scores[idx]! < quietCut) {
        lQuiet = k;
      } else {
        break;
      }
    }

    let rQuiet = 0;
    for (let k = 1; k <= 2; k++) {
      const idx = m + k;
      if (
        idx < scores.length &&
        idx < nextSpike &&
        !cutSet?.has(idx) &&
        !spikeSet.has(idx) &&
        scores[idx]! < quietCut
      ) {
        rQuiet = k;
      } else {
        break;
      }
    }

    let lBridged = 0;
    let rBridged = 0;
    if (lQuiet === 0 && rQuiet === 0) {
      if (
        m - 2 >= prevEnd &&
        !cutSet?.has(m - 1) &&
        !cutSet?.has(m - 2) &&
        !spikeSet.has(m - 1) &&
        !spikeSet.has(m - 2) &&
        scores[m - 1]! < lm * 1.25 &&
        scores[m - 2]! < quietCut
      ) {
        lBridged = 2;
        if (
          m - 3 >= prevEnd &&
          !cutSet?.has(m - 3) &&
          !spikeSet.has(m - 3) &&
          scores[m - 3]! < quietCut
        ) {
          lBridged = 3;
        }
      }

      if (
        m + 2 < scores.length &&
        m + 2 < nextSpike &&
        !cutSet?.has(m + 1) &&
        !cutSet?.has(m + 2) &&
        !spikeSet.has(m + 1) &&
        !spikeSet.has(m + 2) &&
        scores[m + 1]! < lm * 1.25 &&
        scores[m + 2]! < quietCut
      ) {
        rBridged = 2;
        if (
          m + 3 < scores.length &&
          m + 3 < nextSpike &&
          !cutSet?.has(m + 3) &&
          !spikeSet.has(m + 3) &&
          scores[m + 3]! < quietCut
        ) {
          rBridged = 3;
        }
      }
    }

    let start: number;
    let end: number;

    if (lQuiet > rQuiet) {
      start = m - lQuiet;
      end = m + 1;
    } else if (rQuiet > lQuiet) {
      start = m;
      end = m + 1 + rQuiet;
    } else if (lQuiet > 0) {
      let lSum = 0;
      let rSum = 0;
      for (let k = 1; k <= lQuiet; k++) {
        lSum += scores[m - k]!;
        rSum += scores[m + k]!;
      }
      if (lSum < rSum) {
        start = m - lQuiet;
        end = m + 1;
      } else {
        start = m;
        end = m + 1 + rQuiet;
      }
    } else if (rBridged > lBridged) {
      start = m;
      end = m + 1 + rBridged;
    } else if (lBridged > rBridged) {
      start = m - lBridged;
      end = m + 1;
    } else if (lBridged > 0) {
      const lStall = scores[m - 2]! + (lBridged === 3 ? scores[m - 3]! : 0);
      const rStall = scores[m + 2]! + (rBridged === 3 ? scores[m + 3]! : 0);
      const nextCanClaimRight = nextSpike < Infinity && nextSpike - (m + rBridged) <= 2;
      if (lStall < rStall || (nextCanClaimRight && lStall <= rStall * 1.15)) {
        start = m - lBridged;
        end = m + 1;
      } else {
        start = m;
        end = m + 1 + rBridged;
      }
    } else {
      const canLeft = m - 1 >= prevEnd && !cutSet?.has(m - 1) && !spikeSet.has(m - 1);
      const canRight =
        m + 1 < scores.length && m + 1 < nextSpike && !cutSet?.has(m + 1) && !spikeSet.has(m + 1);
      if (canLeft && canRight) {
        start = m - 1;
        end = m + 2;
      } else if (canLeft) {
        start = m - 1;
        end = m + 1;
      } else if (canRight) {
        start = m;
        end = m + 2;
      } else {
        continue;
      }
    }

    const nudge = nudges?.get(m);
    if (nudge) {
      let nextStart = Math.max(0, start + nudge.dStart);
      let nextEnd = Math.min(frameCount - 1, end + nudge.dEnd);
      if (cutSet?.size) {
        for (let p = start - 1; p >= nextStart; p--) {
          if (cutSet.has(p)) {
            nextStart = p + 1;
            break;
          }
        }
        for (let p = end; p < nextEnd; p++) {
          if (cutSet.has(p)) {
            nextEnd = p;
            break;
          }
        }
      }
      start = nextStart;
      end = nextEnd;
    }

    start = Math.max(0, start);
    end = Math.min(frameCount - 1, end);
    if (end - start < 2) continue;

    let blocked = false;
    for (let p = start; p < end; p++) {
      if (cutSet?.has(p)) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const prev = raw[raw.length - 1];
    if (prev && start <= prev.end) {
      let mergeCut = false;
      for (let p = prev.start; p < Math.max(prev.end, end); p++) {
        if (cutSet?.has(p)) {
          mergeCut = true;
          break;
        }
      }
      if (!mergeCut && Math.max(prev.end, end) - prev.start <= 6) {
        prev.end = Math.max(prev.end, end);
        prev.spikes.push(m);
      } else if (start === prev.end) {
        raw.push({ start, end, spikes: [m] });
      } else {
        const clampedStart = prev.end;
        if (end - clampedStart >= 2) raw.push({ start: clampedStart, end, spikes: [m] });
      }
    } else {
      raw.push({ start, end, spikes: [m] });
    }
  }

  const cells: CadenceCell[] = [];
  const globalMed = median(scores);

  for (const cell of raw) {
    const span = cell.end - cell.start;
    const cum = cellArcSteps(scores, cell.start, cell.end, lumas, lumaWidth);
    const total = cum[span]!;
    if (total <= 1e-6) continue;

    // Check whether this cell contains any real stall/pulsation (vs a pure gentle speed-ramp)
    let minStepInCell = Infinity;
    let maxStepInCell = 0;
    for (let k = 0; k < span; k++) {
      const sVal = scores[cell.start + k] ?? 0;
      if (sVal < minStepInCell) minStepInCell = sVal;
      if (sVal > maxStepInCell) maxStepInCell = sVal;
    }
    const hasRealStall =
      minStepInCell < Math.max(0.45, globalMed * 0.78) ||
      maxStepInCell / Math.max(minStepInCell, 1e-6) >= 1.75;

    // Compute raw u coordinates + apply du speed-ramp guardrail on non-stalled cells
    const uCoords = new Float64Array(span + 1);
    uCoords[0] = cell.start;
    uCoords[span] = cell.end;
    for (let k = 1; k < span; k++) {
      uCoords[k] = interpCellCoord((total * k) / span, cum, cell.start);
    }
    if (!hasRealStall) {
      // Gently damp excessive du (> 1.38) so natural camera accelerations don't skip frames
      let maxDu = 0;
      for (let k = 0; k < span; k++) {
        const du = uCoords[k + 1]! - uCoords[k]!;
        if (du > maxDu) maxDu = du;
      }
      if (maxDu > MAX_RAMP_DU) {
        const damp = (MAX_RAMP_DU - 1) / (maxDu - 1);
        for (let k = 1; k < span; k++) {
          const identity = cell.start + k;
          uCoords[k] = identity + (uCoords[k]! - identity) * damp;
        }
      }
    }

    const slots: CadenceSlot[] = [];
    for (let k = 1; k < span; k++) {
      const outIndex = cell.start + k;
      const u = uCoords[k]!;
      if (Math.abs(u - outIndex) < SNAP_EPS) continue;

      const base = Math.max(cell.start, Math.min(cell.end - 1, Math.floor(u)));
      const frac = Math.max(0, Math.min(1, u - base));

      if (frac < EDGE_EPS) {
        if (base === outIndex) continue;
        slots.push({ outIndex, a: base, b: base, t: 0, u: base });
      } else if (frac > 1 - EDGE_EPS) {
        const hi = Math.min(cell.end, base + 1);
        if (hi === outIndex) continue;
        slots.push({ outIndex, a: hi, b: hi, t: 0, u: hi });
      } else {
        slots.push({ outIndex, a: base, b: base + 1, t: frac, u });
      }
    }

    if (slots.length > 0) {
      cells.push({
        start: cell.start,
        end: cell.end,
        spikes: cell.spikes,
        slots,
      });
    }
  }

  return cells;
}

/**
 * Predict post-smoothing step statistics (coefficient of variation and max/median ratio)
 * so the UI can show the exact expected smoothness improvement before running RIFE.
 */
export function estimateCadenceGain(
  scores: number[],
  cells: CadenceCell[],
): {
  framesToSynthesize: number;
  beforeCv: number;
  afterCv: number;
  beforeMaxRatio: number;
  afterMaxRatio: number;
} {
  const n = scores.length + 1;
  const s = new Float64Array(n);
  for (let i = 0; i < scores.length; i++) s[i + 1] = s[i]! + Math.max(0, scores[i]!);

  const u = new Float64Array(n);
  for (let i = 0; i < n; i++) u[i] = i;

  let framesToSynthesize = 0;
  for (const cell of cells) {
    for (const slot of cell.slots) {
      u[slot.outIndex] = slot.u;
      if (slot.a !== slot.b) framesToSynthesize++;
    }
  }

  const afterScores: number[] = [];
  const evalS = (coord: number) => {
    const lo = Math.max(0, Math.min(n - 1, Math.floor(coord)));
    const hi = Math.min(n - 1, lo + 1);
    const frac = coord - lo;
    return s[lo]! + (s[hi]! - s[lo]!) * frac;
  };
  for (let i = 0; i < n - 1; i++) {
    afterScores.push(Math.max(0, evalS(u[i + 1]!) - evalS(u[i]!)));
  }

  const stats = (arr: number[]) => {
    if (!arr.length) return { cv: 0, maxR: 1 };
    const med = median(arr) || 1e-6;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / arr.length;
    const maxV = Math.max(...arr);
    return { cv: Math.sqrt(variance) / med, maxR: maxV / med };
  };

  const before = stats(scores);
  const after = stats(afterScores);
  return {
    framesToSynthesize,
    beforeCv: before.cv,
    afterCv: after.cv,
    beforeMaxRatio: before.maxR,
    afterMaxRatio: after.maxR,
  };
}

/**
 * Detect cadence pulsation spikes per-shot (ignoring deliberate long freeze pauses and
 * stylized limited-animation shots) using local tempo comparison.
 */
export function detectCadencePulsation(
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

  const med = median(scores);
  const shots = segmentShots(scores, lumas.length, cutSet, lumas);
  const t = Math.max(0.25, Math.min(6, options.threshold));
  const ratioCut = 1.04 + (t - 0.25) * 0.095; // ~1.26 at t=2.6
  const pulseCut = 1.22 + (t - 0.25) * 0.22; // ~1.74 at t=2.6

  const rawMarkers: JumpMarker[] = [];
  let dominantPeriod: number | null = null;
  let longestShotLen = -1;

  for (const shot of shots) {
    // Skip deliberate long static freezes and stylized 2s/3s drawn anime shots
    if (shot.isFreeze || shot.isLimitedAnimation) continue;
    const shotScores = scores.slice(shot.start, Math.min(scores.length, shot.end));
    if (shotScores.length < 3) continue;

    const shotInferred = inferCadence(shotScores);
    if (shotInferred && shotScores.length > longestShotLen) {
      dominantPeriod = shotInferred.period;
      longestShotLen = shotScores.length;
    }

    const shotLmeds = localMedians(shotScores, 6, undefined, false);
    const shotTempo = baseTempo(shotScores, shotInferred?.period ?? 5);

    for (let li = 0; li < shotScores.length; li++) {
      const i = shot.start + li;
      if (cutSet.has(i)) continue;
      if (!isPeak(shotScores, li)) continue;

      // Blend local median with centered base_tempo so camera ramps don't bias spikes
      const lm = Math.max(1e-6, Math.min(shotLmeds[li]!, shotTempo[li]! * 1.12));
      const r = shotScores[li]! / lm;

      if (li === 0 && shotScores[0]! < (shotScores[1] ?? 0) * 1.25) continue;
      if (
        li === shotScores.length - 1 &&
        shotScores[li]! < (shotScores[li - 1] ?? 0) * 1.25
      ) {
        continue;
      }

      let minNeighbor = Infinity;
      let minImmediate = Infinity;
      for (const d of [-2, -1, 1, 2]) {
        const lj = li + d;
        if (lj < 0 || lj >= shotScores.length) continue;
        if (shotScores[lj]! < minNeighbor) minNeighbor = shotScores[lj]!;
        if (Math.abs(d) === 1 && shotScores[lj]! < minImmediate) minImmediate = shotScores[lj]!;
      }
      const pulse = minNeighbor < Infinity ? shotScores[li]! / Math.max(minNeighbor, 1e-4) : r;
      const hasStallDip = minNeighbor < lm * 0.85;
      const hasImmediateStall = minImmediate < lm * 0.85;

      const standardHit =
        r >= ratioCut && ((hasStallDip && pulse >= pulseCut) || r >= ratioCut * 1.45);
      const edgeStallHit = r >= 1.1 && hasImmediateStall && pulse >= pulseCut * 1.04;

      if (standardHit || edgeStallHit) {
        rawMarkers.push({
          afterIndex: i,
          score: pulse,
          cadenceAligned:
            shotInferred != null &&
            !shotInferred.phaseShifting &&
            (li - shotInferred.phase) % shotInferred.period === 0,
          kind: "cadence",
        });
      }
    }
  }

  const pruned = pruneClose(rawMarkers, 3);
  const cells = buildCadenceCells(
    scores,
    pruned.map((m) => m.afterIndex),
    lumas.length,
    cutSet,
    lumas,
  );

  const markers = pruned
    .map((m) => {
      const cell = cells.find((c) => c.spikes.includes(m.afterIndex));
      return cell ? { ...m, cell: { start: cell.start, end: cell.end } } : null;
    })
    .filter((m): m is NonNullable<typeof m> => m !== null);

  const fallbackInferred = dominantPeriod ?? inferCadence(scores, cutSet)?.period ?? null;

  return {
    scores,
    median: med,
    markers,
    sceneCuts,
    inferredPeriod: fallbackInferred,
    frameCount: lumas.length,
  };
}
