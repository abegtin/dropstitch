import { describe, expect, it } from "vitest";
import { analyzeVfr, fitSize, inferFps } from "./extract";
import {
  detectBoth,
  detectFreezes,
  detectJumps,
  detectSceneCuts,
  extrasToRuns,
  inferCadence,
  localRobustZ,
} from "./detect";
import {
  buildCadenceCells,
  buildSeamCellsForDrops,
  detectAnovaGrid,
  detectCadencePulsation,
  estimateCadenceGain,
  segmentShots,
} from "./cadence";
import { buildTimelineSlots } from "./timeline";
import { applyTpdfDeband, colorMatchNeighbors } from "./color";
import {
  buildDiffHeatmap,
  computePostRepairQa,
  computeSharpnessRatio,
  computeSteadyEta,
  diagnoseClip,
  evaluatePostGate,
  laplacianVariance,
} from "./qa";
import { computeFlatness, downsampleLuma2x, pairFadeRatio } from "./luma";
import { buildCanaryPattern, interiorRgbMad, recommendedThreads } from "./rife";
import { MODEL_CATALOG, normalizeQuality } from "./model-cache";
import { planFreezeFillOrder } from "./freeze-fill";
import { DEFAULT_PREFS } from "./prefs";
import { isVideoFile } from "@/components/dropstitch/GlobalDropOverlay";

function makeGradientFrame(offset: number, w = 64, h = 36): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x + offset * 2.2;
      const v = y + offset * 0.6;
      const val =
        128 +
        50 * Math.sin(u * 0.16) +
        35 * Math.cos(v * 0.22) +
        20 * Math.sin((u + v) * 0.11);
      out[y * w + x] = Math.max(0, Math.min(255, Math.round(val)));
    }
  }
  return out;
}

function makeInvertSceneFrame(offset: number, w = 64, h = 36): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x - offset * 1.5;
      const band = y > h * 0.55 ? 215 : 22;
      const checker = ((Math.floor(u / 8) + Math.floor(y / 8)) & 1) === 0 ? 18 : -18;
      out[y * w + x] = Math.max(0, Math.min(255, band + checker));
    }
  }
  return out;
}

function makeImageData(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const o = (y * w + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { width: w, height: h, data, colorSpace: "srgb" } as ImageData;
}

describe("extract.inferFps, analyzeVfr & fitSize", () => {
  it("preserves exact 30 vs 29.97 and 24 vs 23.976 without mis-snapping", () => {
    const mk = (fps: number, n = 120) => Array.from({ length: n }, (_, i) => i / fps);
    expect(inferFps(mk(30))).toBe(30);
    expect(inferFps(mk(30000 / 1001))).toBe(29.97);
    expect(inferFps(mk(24))).toBe(24);
    expect(inferFps(mk(24000 / 1001))).toBe(23.976);
    expect(inferFps(mk(25))).toBe(25);
    expect(inferFps(mk(60))).toBe(60);
    expect(inferFps(mk(60000 / 1001))).toBe(59.94);
  });

  it("distinguishes CFR from VFR timestamp jitter", () => {
    const cfr = Array.from({ length: 100 }, (_, i) => i / 30);
    expect(analyzeVfr(cfr).isVfr).toBe(false);

    const vfr: number[] = [0];
    for (let i = 1; i < 100; i++) {
      const dt = i % 5 === 0 ? 1 / 18 : 1 / 30;
      vfr.push(vfr[i - 1]! + dt);
    }
    const vInfo = analyzeVfr(vfr);
    expect(vInfo.isVfr).toBe(true);
    expect(vInfo.jitterPct).toBeGreaterThan(10);
  });

  it("supports full 4K fitSize without silently clamping to 1920", () => {
    expect(fitSize(3840, 2160, 4096)).toEqual({ w: 3840, h: 2160 });
    expect(fitSize(3840, 2160, 1920)).toEqual({ w: 1920, h: 1080 });
    expect(fitSize(2160, 3840, 4096)).toEqual({ w: 2160, h: 3840 });
  });
});

describe("detectSceneCuts & localRobustZ", () => {
  it("detects a real hard scene cut and excludes it from drop markers by default", () => {
    const lumas: Uint8Array[] = [];
    for (let i = 0; i < 20; i++) lumas.push(makeGradientFrame(i));
    for (let i = 0; i < 20; i++) lumas.push(makeInvertSceneFrame(i));

    const cuts = detectSceneCuts(lumas);
    expect(cuts.map((c) => c.afterIndex)).toContain(19);

    const skipped = detectJumps(lumas, {
      threshold: 2.0,
      cadence: "off",
      customPeriod: 24,
      skipSceneCuts: true,
    });
    expect(skipped.markers.some((m) => m.afterIndex === 19)).toBe(false);

    const kept = detectJumps(lumas, {
      threshold: 2.0,
      cadence: "off",
      customPeriod: 24,
      skipSceneCuts: false,
    });
    expect(kept.markers.some((m) => m.afterIndex === 19)).toBe(true);
  });

  it("catches skips inside slow segments after fast openings via localRobustZ", () => {
    const scores: number[] = [];
    // Fast opening (MAD ~ 12)
    for (let i = 0; i < 80; i++) scores.push(12 + (i % 2) * 0.4);
    // Slow tail (MAD ~ 2.2) with drops (MAD ~ 4.2) at 104 and 128 — below global median!
    for (let i = 80; i < 150; i++) {
      scores.push(i === 104 || i === 128 ? 4.4 : 2.2 + (i % 2) * 0.1);
    }
    const lz = localRobustZ(scores, 16);
    expect(lz[104]!).toBeGreaterThan(3.5);
    expect(lz[128]!).toBeGreaterThan(3.5);
  });
});

describe("inferCadence (mod-4 / mod-5 with phase shift)", () => {
  it("detects period 5 even with a smooth middle and a phase shift", () => {
    const scores: number[] = [];
    for (let i = 0; i < 120; i++) {
      if (i < 22) {
        const r = i % 5;
        scores.push(r === 4 ? 5.0 : r === 2 || r === 3 ? 1.6 : 3.1);
      } else if (i < 58) {
        scores.push(2.8);
      } else {
        const r = (i - 58) % 5;
        scores.push(r === 0 ? 4.6 : r === 1 || r === 2 ? 1.5 : 2.75);
      }
    }
    const inf = inferCadence(scores);
    expect(inf).not.toBeNull();
    expect(inf!.period).toBe(5);
    expect(inf!.phaseShifting).toBe(true);
  });
});

describe("cadence.ts surgical duration-locked smoother", () => {
  it("smooths both pre-spike and post-spike stalls while leaving smooth spans untouched", () => {
    const n = 90;
    const steps: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      if (i < 20) {
        const r = i % 5;
        steps.push(r === 2 || r === 3 ? 0.5 : r === 4 ? 2.0 : 1.0);
      } else if (i < 50) {
        steps.push(1.0);
      } else {
        const r = (i - 50) % 5;
        steps.push(r === 0 ? 2.0 : r === 1 || r === 2 ? 0.5 : 1.0);
      }
    }
    const lumas: Uint8Array[] = [];
    let pose = 0;
    lumas.push(makeGradientFrame(pose));
    for (const st of steps) {
      pose += st;
      lumas.push(makeGradientFrame(pose));
    }

    const det = detectCadencePulsation(lumas, {
      threshold: 2.6,
      cadence: "auto",
      customPeriod: 5,
      skipSceneCuts: true,
    });
    expect(det.sceneCuts.length).toBe(0);
    expect(det.markers.length).toBeGreaterThanOrEqual(10);

    const cells = buildCadenceCells(
      det.scores,
      det.markers.map((m) => m.afterIndex),
      lumas.length,
    );
    expect(cells.length).toBeGreaterThanOrEqual(10);

    const touchedInSmooth = cells.some((c) =>
      c.slots.some((s) => s.outIndex >= 22 && s.outIndex <= 48),
    );
    expect(touchedInSmooth).toBe(false);

    const gain = estimateCadenceGain(det.scores, cells);
    expect(gain.afterCv).toBeLessThan(gain.beforeCv * 0.55);
    expect(gain.afterMaxRatio).toBeLessThan(gain.beforeMaxRatio * 0.8);

    const replacedSet = new Set(cells.flatMap((c) => c.slots.map((s) => s.outIndex)));
    const tl = buildTimelineSlots(lumas.length, new Map(), replacedSet, new Set());
    expect(tl.slots.length).toBe(lumas.length);
    expect(tl.inserted).toBe(0);
    expect(tl.removedN).toBe(0);
  });

  it("never builds a cadence cell across a scene cut", () => {
    const scores = [2.8, 2.8, 1.4, 1.4, 4.8, 35.0, 1.4, 1.4, 2.8, 2.8];
    const cuts = new Set([5]);
    const cells = buildCadenceCells(scores, [4], scores.length + 1, cuts);
    expect(cells.length).toBe(1);
    expect(cells[0]!.end).toBeLessThanOrEqual(5);
  });

  it("bridges a 1-frame normal gap between spike and paired stalls ([SPIKE, norm, S, S])", () => {
    // Mirrors the phase-shifted mod-5 pattern: spike at 3, normal at 4, stalls at 5 and 6
    const scores = [2.0, 2.0, 2.0, 3.9, 2.1, 1.1, 1.2, 2.0, 3.9, 2.1, 1.1, 1.2, 2.0, 2.0];
    const cells = buildCadenceCells(scores, [3, 8], scores.length + 1);
    expect(cells.length).toBe(2);
    expect(cells[0]!.start).toBe(3);
    expect(cells[0]!.end).toBe(7);
    expect(cells[1]!.start).toBe(8);
    expect(cells[1]!.end).toBe(12);
    const gain = estimateCadenceGain(scores, cells);
    expect(gain.afterCv).toBeLessThan(0.05);
  });

  it("bridges reverse phase-shifted stalls ([S, S, norm, SPIKE])", () => {
    const scores = [2.0, 2.0, 1.1, 1.2, 2.1, 3.9, 2.0, 1.1, 1.2, 2.1, 3.9, 2.0, 2.0];
    const cells = buildCadenceCells(scores, [5, 10], scores.length + 1);
    expect(cells.length).toBe(2);
    expect(cells[0]!.start).toBe(2);
    expect(cells[0]!.end).toBe(6);
    expect(cells[1]!.start).toBe(7);
    expect(cells[1]!.end).toBe(11);
  });
});

describe("detectFreezes & detectBoth", () => {
  it("finds freeze runs and suppresses exit spikes in Both mode", () => {
    const luma = (v: number, n = 64) => Uint8Array.from({ length: n }, () => v);
    const frames: Uint8Array[] = [];
    for (let i = 0; i < 8; i++) frames.push(luma(20 + i * 12));
    const held = luma(200);
    frames.push(held, held, held, held);
    frames.push(luma(40), luma(80), luma(120));

    const r = detectFreezes(frames, {
      threshold: 2.6,
      cadence: "off",
      customPeriod: 24,
      skipSceneCuts: false,
    });
    const extras = r.markers.map((m) => m.afterIndex);
    const runs = extrasToRuns(extras, frames.length);
    expect(extras.length).toBeGreaterThanOrEqual(2);
    expect(runs.length).toBe(1);

    const both = detectBoth(frames, {
      threshold: 2.6,
      cadence: "off",
      customPeriod: 24,
      preset: "hybrid",
      skipSceneCuts: false,
    });
    const holdSet = new Set(extras);
    const leaked = both.markers.filter((m) => m.kind !== "freeze" && holdSet.has(m.afterIndex));
    expect(leaked.length).toBe(0);
  });
});

describe("QA sharpness, ETA & diff heatmap", () => {
  it("flags blurry synthesized frames via Laplacian variance ratio", () => {
    const sharp = makeImageData(64, 64, (x, y) => {
      const v = ((x >> 1) + (y >> 1)) & 1 ? 220 : 30;
      return [v, v, v];
    });
    const blurry = makeImageData(64, 64, (x, y) => {
      const v = Math.round(125 + 15 * Math.sin(x * 0.2) * Math.cos(y * 0.2));
      return [v, v, v];
    });
    expect(laplacianVariance(sharp)).toBeGreaterThan(laplacianVariance(blurry) * 5);
    expect(computeSharpnessRatio(sharp, sharp, sharp)).toBeCloseTo(1, 2);
    expect(computeSharpnessRatio(blurry, sharp, sharp)).toBeLessThan(0.5);
  });

  it("computes conservative steady-state ETA only after >=2 warm samples", () => {
    expect(computeSteadyEta([], 20)).toBeNull();
    expect(computeSteadyEta([500], 20)).toBeNull();
    const eta = computeSteadyEta([1000, 1000, 1000], 10);
    expect(eta).toBe("~9s–13s left");
  });

  it("produces t-weighted color matching and thermal diff heatmap", () => {
    const solid = (v: number) => new Uint8ClampedArray([v, v, v, 255, v, v, v, 255]);
    const early = colorMatchNeighbors(solid(125), solid(50), solid(200), 0.2);
    const late = colorMatchNeighbors(solid(125), solid(50), solid(200), 0.8);
    expect(early[0]!).toBeLessThan(125);
    expect(late[0]!).toBeGreaterThan(125);

    // Ensure ImageData exists in Node for buildDiffHeatmap check
    if (typeof globalThis.ImageData !== "undefined") {
      const a = makeImageData(16, 16, () => [20, 20, 20]);
      const b = makeImageData(16, 16, (x) => (x < 8 ? [20, 20, 20] : [140, 140, 140]));
      const diff = buildDiffHeatmap(a, b, 4);
      expect(diff.data[0]!).toBeLessThan(40);
      expect(diff.data[8 * 4]!).toBeGreaterThan(200);
    }
  });
});

describe("Curated model catalog, triage & drag-and-drop filter", () => {
  it("normalizes retired legacy models onto curated active models", () => {
    expect(MODEL_CATALOG.map((m) => m.quality)).toEqual(["rife426", "rife425", "amt", "rife"]);
    expect(normalizeQuality("rife47")).toBe("rife425");
    expect(normalizeQuality("fast")).toBe("dis");
    expect(normalizeQuality("better")).toBe("dis");
    expect(normalizeQuality("dense")).toBe("dis");
    expect(normalizeQuality("amt")).toBe("amt");
    expect(normalizeQuality("unknown")).toBe("rife426");
  });

  it("filters supported video files accurately for drag-and-drop", () => {
    expect(isVideoFile({ name: "shot_01.mp4", type: "video/mp4" })).toBe(true);
    expect(isVideoFile({ name: "PLATE_PRORES.MOV", type: "" })).toBe(true);
    expect(isVideoFile({ name: "clip.webm", type: "video/webm" })).toBe(true);
    expect(isVideoFile({ name: "still.png", type: "image/png" })).toBe(false);
    expect(isVideoFile({ name: "notes.json", type: "application/json" })).toBe(false);
  });

  it("auto-triages synthetic mod-5 pulsation clip as Cadence Smooth", () => {
    const lumas: Uint8Array[] = [];
    let pose = 0;
    lumas.push(makeGradientFrame(pose));
    for (let i = 0; i < 60; i++) {
      const r = i % 5;
      pose += r === 0 ? 2.1 : r === 2 || r === 3 ? 0.45 : 1.0;
      lumas.push(makeGradientFrame(pose));
    }
    const diag = diagnoseClip(lumas, undefined, 24);
    expect(diag.recommendedMode).toBe("cadence");
    expect(diag.inferredPeriod).toBe(5);
  });
});

describe("v3 P0.1: WebGPU canary & adaptive CPU thread scaling", () => {
  it("scales WASM threads safely across 4–16+ core machines", () => {
    expect(recommendedThreads(4)).toBe(3);
    expect(recommendedThreads(6)).toBe(4);
    expect(recommendedThreads(8)).toBe(4);
    expect(recommendedThreads(10)).toBe(6);
    expect(recommendedThreads(12)).toBe(7);
    expect(recommendedThreads(16)).toBe(8);
    expect(recommendedThreads(32)).toBe(8);
  });

  it("validates canary ground-truth MAD and ignores 4px edge border", () => {
    const a = buildCanaryPattern(0, 128);
    const mid = buildCanaryPattern(2, 128);
    const bad = buildCanaryPattern(12, 128);
    expect(interiorRgbMad(mid, mid, 128, 16)).toBe(0);
    expect(interiorRgbMad(a, mid, 128, 16)).toBeGreaterThan(2);
    expect(interiorRgbMad(bad, mid, 128, 16)).toBeGreaterThan(8);
  });
});

describe("v3 P1.1: Two-scale MAD, fade-ratio guard, grain freezes & flicker merge", () => {
  it("suppresses uniform exposure fades via pairFadeRatio", () => {
    const base = makeGradientFrame(0);
    const panned = makeGradientFrame(2.5);
    const faded = new Uint8Array(base.length);
    for (let i = 0; i < base.length; i++) faded[i] = Math.min(255, base[i]! + 28);

    expect(pairFadeRatio(base, faded)).toBeGreaterThan(0.85);
    expect(pairFadeRatio(base, panned)).toBeLessThan(0.45);
  });

  it("cancels high-frequency grain in 2x2 coarse luma and catches grained freezes", () => {
    const w = 64;
    const h = 36;
    const addGrain = (src: Uint8Array, sign: number, amp = 5) => {
      const out = new Uint8Array(src.length);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const g = (((x + y) & 1) === 0 ? 1 : -1) * sign * amp;
          out[y * w + x] = Math.max(0, Math.min(255, src[y * w + x]! + g));
        }
      }
      return out;
    };
    const f0 = makeGradientFrame(0, w, h);
    const c0 = downsampleLuma2x(addGrain(f0, 1, 6), w, h);
    const c1 = downsampleLuma2x(addGrain(f0, -1, 6), w, h);
    let coarseDiff = 0;
    for (let i = 0; i < c0.data.length; i++) coarseDiff += Math.abs(c0.data[i]! - c1.data[i]!);
    expect(coarseDiff / c0.data.length).toBeLessThan(0.5);

    const seq: Uint8Array[] = [];
    for (let i = 0; i < 12; i++) seq.push(makeGradientFrame(i * 1.4, w, h));
    const held = makeGradientFrame(12 * 1.4, w, h);
    seq.push(addGrain(held, 1, 2), addGrain(held, -1, 2), addGrain(held, 1, 2));
    for (let i = 15; i < 26; i++) seq.push(makeGradientFrame(i * 1.4, w, h));

    const frz = detectFreezes(seq, {
      threshold: 2.6,
      cadence: "off",
      customPeriod: 24,
      skipSceneCuts: true,
    });
    expect(frz.markers.map((m) => m.afterIndex)).toContain(13);
    expect(frz.markers.map((m) => m.afterIndex)).toContain(14);
  });

  it("auto-suggests midCountOverride=2 on a genuine double drop", () => {
    const lumas: Uint8Array[] = [];
    let pose = 0;
    for (let i = 0; i < 40; i++) {
      lumas.push(makeGradientFrame(pose));
      pose += i === 20 ? 3.2 : 1.0;
    }
    const det = detectJumps(lumas, {
      threshold: 2.2,
      cadence: "off",
      customPeriod: 24,
      skipSceneCuts: true,
    });
    const m20 = det.markers.find((m) => m.afterIndex === 20);
    expect(m20).toBeDefined();
    expect(m20?.midCountOverride).toBeGreaterThanOrEqual(2);
  });
});

describe("v3 P1.2–P1.4: Flatness, shot segmentation, ANOVA grid, 3-way repeats & SEAM drops", () => {
  it("distinguishes flat cel-shaded animation frames from textured live-action", () => {
    const w = 64;
    const h = 36;
    const anime = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        anime[y * w + x] = x < 32 ? 210 : 40;
      }
    }
    const textured = makeGradientFrame(0, w, h);
    expect(computeFlatness(anime, w, h)).toBeGreaterThan(0.8);
    expect(computeFlatness(textured, w, h)).toBeLessThan(0.5);
  });

  it("isolates deliberate multi-frame freeze holds inside segmentShots", () => {
    const scores = [
      3.0, 3.0, 3.0, 3.0, 3.0,
      0.05, 0.05, 0.05, 0.05, // 4-frame deliberate freeze pause
      3.0, 3.0, 3.0, 3.0, 3.0,
    ];
    const shots = segmentShots(scores, scores.length + 1);
    expect(shots.some((s) => s.isFreeze)).toBe(true);
    expect(shots.filter((s) => !s.isFreeze).length).toBe(2);
  });

  it("detects subtle period-3 micro-wobble via One-Way ANOVA grid and ignores clean motion", () => {
    const wobble: number[] = [];
    for (let i = 0; i < 90; i++) {
      const r = i % 3;
      wobble.push(r === 0 ? 3.45 : r === 1 ? 2.85 : 2.7);
    }
    const grid = detectAnovaGrid(wobble);
    expect(grid).not.toBeNull();
    expect(grid!.period).toBe(3);
    expect(grid!.fStat).toBeGreaterThan(8);
    const meanPhase =
      grid!.phaseAdvances.reduce((a, b) => a + b, 0) / grid!.phaseAdvances.length;
    expect(meanPhase).toBeCloseTo(1.0, 3);

    const clean = Array.from({ length: 90 }, (_, i) => 3.0 + ((i % 7) - 3) * 0.01);
    expect(detectAnovaGrid(clean)).toBeNull();
  });

  it("classifies 3-way repeats (held vs inserted vs held-drop) and builds duration-locked SEAM cells", () => {
    const scores = [
      3.0, 3.0, 3.0,
      0.05, 6.2, // held (1 extra, exit ~2x)
      3.0, 3.0, 3.0,
      0.05, 3.1, // inserted extra copy (exit ~1x)
      3.0, 3.0, 3.0,
      0.05, 9.5, // held-drop (exit ~3.1x -> lost frames)
      3.0, 3.0, 3.0,
    ];
    const runs = extrasToRuns([4, 9, 14], scores.length + 1, undefined, scores);
    expect(runs.length).toBe(3);
    expect(runs[0]!.kind).toBe("held");
    expect(runs[1]!.kind).toBe("inserted");
    expect(runs[2]!.kind).toBe("held-drop");

    const dropScores = Array.from({ length: 40 }, (_, i) => (i === 18 ? 6.4 : 3.0));
    const seamCells = buildSeamCellsForDrops(dropScores, [18], 41, new Set([10, 25]));
    expect(seamCells.length).toBe(1);
    expect(seamCells[0]!.start).toBeGreaterThanOrEqual(11);
    expect(seamCells[0]!.end).toBeLessThanOrEqual(25);
    const gain = estimateCadenceGain(dropScores, seamCells);
    expect(gain.afterMaxRatio).toBeLessThan(gain.beforeMaxRatio * 0.75);
  });
});

describe("v3 P1.5 & P2.2: Post-Gate warp guard, double-image ghost check, contrast match & TPDF deband", () => {
  it("accepts clean midframe, rejects corrupted warp, and flags cross-fade ghosting", () => {
    const w = 64;
    const h = 64;
    const a = makeImageData(w, h, (x, y) => {
      const v = x >= 16 && x < 32 && y >= 16 && y < 48 ? 220 : 30;
      return [v, v, v];
    });
    const b = makeImageData(w, h, (x, y) => {
      const v = x >= 24 && x < 40 && y >= 16 && y < 48 ? 220 : 30;
      return [v, v, v];
    });
    const cleanMid = makeImageData(w, h, (x, y) => {
      const v = x >= 20 && x < 36 && y >= 16 && y < 48 ? 220 : 30;
      return [v, v, v];
    });
    const ghostCrossfade = makeImageData(w, h, (x, y) => {
      const o = (y * w + x) * 4;
      const v = Math.round(0.5 * (a.data[o]! + b.data[o]!));
      return [v, v, v];
    });
    const brokenWarp = makeImageData(w, h, (x, y) => {
      const v = ((x + y) & 1) ? 245 : 10;
      return [v, v, v];
    });

    const gClean = evaluatePostGate(cleanMid, a, b, 0.5, 1.0);
    expect(gClean.accepted).toBe(true);
    expect(gClean.ghostWarning).toBe(false);

    const gBroken = evaluatePostGate(brokenWarp, a, b, 0.5, 1.0);
    expect(gBroken.accepted).toBe(false);

    const gGhost = evaluatePostGate(ghostCrossfade, a, b, 0.5, 0.65);
    expect(gGhost.ghostWarning).toBe(true);
  });

  it("computes p90, 3rd hitch & verdict in computePostRepairQa", () => {
    const lumas: Uint8Array[] = [];
    for (let i = 0; i < 20; i++) lumas.push(makeGradientFrame(i));
    // Inject a freeze duplicate at f10
    lumas[10] = lumas[9]!;
    const scores = lumas.slice(0, -1).map((_, i) => {
      let s = 0;
      for (let p = 0; p < lumas[i]!.length; p++) s += Math.abs(lumas[i + 1]![p]! - lumas[i]![p]!);
      return s / lumas[i]!.length;
    });
    const fixedMid = makeGradientFrame(10);
    const fixedImg = makeImageData(64, 36, (x, y) => {
      const v = fixedMid[y * 64 + x]!;
      return [v, v, v];
    });
    const qa = computePostRepairQa(
      lumas,
      scores,
      new Map(),
      new Map([[10, fixedImg]]),
      new Set(),
      64,
      36,
      new Map(),
    );
    expect(qa).not.toBeNull();
    expect(qa!.p90After).toBeDefined();
    expect(qa!.thirdHitchAfter).toBeDefined();
    expect(qa!.verdict === "clean" || qa!.verdict === "improved").toBe(true);
  });

  it("matches contrast std in colorMatchNeighbors and softly dithers smooth bands in applyTpdfDeband", () => {
    // Low-contrast synth vs high-contrast bracketing neighbors
    const mkRow = (lo: number, hi: number) =>
      new Uint8ClampedArray([
        lo, lo, lo, 255,
        hi, hi, hi, 255,
        lo, lo, lo, 255,
        hi, hi, hi, 255,
      ]);
    const synth = mkRow(110, 140);
    const a = mkRow(60, 200);
    const b = mkRow(60, 200);
    const matched = colorMatchNeighbors(synth, a, b, 0.5);
    // Contrast spread should widen toward neighbors (clamped safely to <=1.25x gain)
    expect(matched[4]! - matched[0]!).toBeGreaterThan(synth[4]! - synth[0]!);

    // Smooth gradient band vs sharp step edge for TPDF deband
    const band = makeImageData(32, 16, (x) => {
      const v = x < 16 ? 80 : 81;
      return [v, v, v];
    });
    const out = applyTpdfDeband(band.data, 32, 16, 0, 1.0);
    let changed = 0;
    for (let i = 0; i < out.length; i += 4) {
      if (out[i] !== band.data[i]) changed++;
    }
    expect(changed).toBeGreaterThan(10);
  });
});

describe("Default UX & Hero-derived core engine upgrades", () => {
  it("defaults new visitors to Obsidian Dark theme and sharp single-pass RIFE (ensemble=false)", () => {
    expect(DEFAULT_PREFS.theme).toBe("dark");
    expect(DEFAULT_PREFS.ensemble).toBe(false);
    expect(DEFAULT_PREFS.quality).toBe("rife426");
  });

  it("redistributes MAD-saturated fast-motion drops across a 9-frame seam window without under-weighting", () => {
    // Fast-motion 1f drop whose raw MAD saturated to only 1.45x local baseline
    const scores = Array.from({ length: 40 }, (_, i) => (i === 20 ? 21.8 : 15.0));
    const cells = buildSeamCellsForDrops(scores, [20], 41);
    expect(cells.length).toBe(1);
    const cell = cells[0]!;
    expect(cell.start).toBe(16);
    expect(cell.end).toBe(25); // 9-interval window (halfWidth=4)
    // Bridge slot inside drop pair (20->21) should sit smoothly across the gap
    const bridgeSlots = cell.slots.filter((s) => s.a === 20 && s.b === 21);
    expect(bridgeSlots.length).toBeGreaterThanOrEqual(1);
  });

  it("plans single-pass freeze fill for short holds (<=3f) and binary subdivision for long holds (>=4f)", () => {
    // Short holds (1..3 frozen frames): strictly generation 1 from original bracketing frames
    for (const n of [1, 2, 3]) {
      const steps = planFreezeFillOrder(n);
      expect(steps.length).toBe(n);
      expect(steps.every((s) => s.generation === 1 && s.left === -1 && s.right === n)).toBe(true);
    }

    // Long holds (4..7 frozen frames): midpoint synthesized first near t=0.5, max depth <= 2, valid dependency order
    for (const n of [4, 5, 6, 7]) {
      const steps = planFreezeFillOrder(n);
      expect(steps.length).toBe(n);
      expect(steps[0]!.generation).toBe(1);
      expect(steps[0]!.t).toBeGreaterThanOrEqual(0.35);
      expect(steps[0]!.t).toBeLessThanOrEqual(0.65);
      const resolved = new Set<number>([-1, n]);
      for (const st of steps) {
        expect(resolved.has(st.left)).toBe(true);
        expect(resolved.has(st.right)).toBe(true);
        expect(st.generation).toBeLessThanOrEqual(2);
        expect(st.t).toBeGreaterThan(0);
        expect(st.t).toBeLessThan(1);
        resolved.add(st.index);
      }
      expect(resolved.size).toBe(n + 2);
    }
  });
});
