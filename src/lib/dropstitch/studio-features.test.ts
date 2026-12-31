import { afterEach, describe, expect, it } from "vitest";
import {
  estimateMp4Output,
  formatTimecode,
  nextTimecodeFormat,
  parseFrameOrTimecode,
  smpteTimecode,
} from "./format";
import {
  analyzeExtendedCadence,
  blendFrameStrength,
  buildClipTelemetry,
  computeSsim,
  computeSynthSsim,
  detectBlackAndFlashFrames,
  isStaticCamera,
  measureLumaFlicker,
} from "./diagnostics";
import {
  buildCmx3600Edl,
  buildDaVinciResolveCsv,
  buildFcpXmlMarkers,
  buildQaMarkdown,
} from "./nle-export";
import { parseProject, serializeProject } from "./project";
import {
  DEFAULT_PREFS,
  loadPrefs,
  recordModelBenchmark,
  resetPrefs,
  savePrefs,
} from "./prefs";
import { buildCadenceCells } from "./cadence";
import { buildClientReviewSteps } from "./client-review-export";
import { computeActiveOutputKeys, computePostRepairQa } from "./qa";
import type { CellNudge, ClipMeta, JumpMarker, PostRepairQa, SceneCut } from "./types";

function makeSolidLuma(val: number, len = 64 * 36): Uint8Array {
  return Uint8Array.from({ length: len }, () => val);
}

function makePatternImageData(
  w: number,
  h: number,
  fn: (x: number, y: number) => [number, number, number],
): ImageData {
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

const sampleMeta: ClipMeta = {
  name: 'demo_shot_03, "clean".mp4',
  width: 1920,
  height: 1080,
  fps: 24,
  frameCount: 120,
  duration: 5,
  source: "file",
  codec: "avc1.640028",
};

describe("format.ts — SMPTE timecode, parser & export estimator", () => {
  it("formats SMPTE HH:MM:SS:FF accurately across rates", () => {
    expect(smpteTimecode(0, 24)).toBe("00:00:00:00");
    expect(smpteTimecode(25, 24)).toBe("00:00:01:01");
    expect(smpteTimecode(24 * 60 * 60 + 24 * 12 + 7, 24)).toBe("01:00:12:07");
    expect(smpteTimecode(90, 30)).toBe("00:00:03:00");
  });

  it("cycles and formats timecode display modes", () => {
    expect(nextTimecodeFormat("frames")).toBe("smpte");
    expect(nextTimecodeFormat("smpte")).toBe("seconds");
    expect(nextTimecodeFormat("seconds")).toBe("frames");
    expect(formatTimecode(36, 24, "frames")).toBe("f36");
    expect(formatTimecode(36, 24, "smpte")).toBe("00:00:01:12");
    expect(formatTimecode(36, 24, "seconds")).toBe("1.50s");
  });

  it("parses raw frame indices, seconds, SMPTE, and MM:SS.xx with clamping", () => {
    expect(parseFrameOrTimecode("42", 24, 200)).toBe(42);
    expect(parseFrameOrTimecode("f142", 24, 200)).toBe(142);
    expect(parseFrameOrTimecode("2.5s", 24, 200)).toBe(60);
    expect(parseFrameOrTimecode("00:00:03:12", 24, 200)).toBe(84);
    expect(parseFrameOrTimecode("01:02:10", 24, 2000)).toBe(62 * 24 + 10);
    expect(parseFrameOrTimecode("0:05.50", 24, 200)).toBe(132);
    expect(parseFrameOrTimecode("9999", 24, 200)).toBe(200);
    expect(parseFrameOrTimecode("not-a-timecode", 24, 200)).toBeNull();
    expect(parseFrameOrTimecode("", 24, 200)).toBeNull();
  });

  it("estimates MP4 bitrate and size monotonically with quality and resolution", () => {
    const std = estimateMp4Output(1920, 1080, 240, 24, "compact");
    const high = estimateMp4Output(1920, 1080, 240, 24, "high");
    const master = estimateMp4Output(1920, 1080, 240, 24, "master");
    const uhd = estimateMp4Output(3840, 2160, 240, 24, "master");
    expect(std.mbps).toBeLessThan(high.mbps);
    expect(high.mbps).toBeLessThan(master.mbps);
    expect(master.mb).toBeLessThan(uhd.mb);
  });
});

describe("diagnostics.ts — forensic anomalies, extended cadence, SSIM & blend", () => {
  it("detects isolated black and bright flash frames without false positives", () => {
    const lumas: Uint8Array[] = [];
    for (let i = 0; i < 12; i++) lumas.push(makeSolidLuma(110));
    lumas[4] = makeSolidLuma(2); // solid black defect
    lumas[9] = makeSolidLuma(250); // white flash defect
    const res = detectBlackAndFlashFrames(lumas);
    expect(res.blackFrames.map((b) => b.index)).toEqual([4]);
    expect(res.flashFrames.map((f) => f.index)).toEqual([9]);
  });

  it("distinguishes smooth fades from alternating luma flicker", () => {
    // Smooth ramp (fade-in): 2nd derivative is 0 -> none
    const fade = Array.from({ length: 16 }, (_, i) => makeSolidLuma(40 + i * 8));
    expect(measureLumaFlicker(fade).severity).toBe("none");

    // Alternating +/- 12 luma flicker -> strong
    const flick = Array.from({ length: 16 }, (_, i) => makeSolidLuma(i % 2 === 0 ? 115 : 140));
    const stats = measureLumaFlicker(flick);
    expect(stats.severity).toBe("strong");
    expect(stats.score).toBeGreaterThanOrEqual(2.8);
  });

  it("flags static / locked-off cameras and clears active camera motion", () => {
    expect(isStaticCamera([0.2, 0.3, 0.25, 0.4, 0.28, 0.31])).toBe(true);
    expect(isStaticCamera([2.1, 2.4, 2.2, 2.5, 2.3, 2.0])).toBe(false);
  });

  it("identifies extended Mod-3, Mod-4, and Mod-5 cadence locks with confidence %", () => {
    for (const period of [3, 4, 5]) {
      const scores = Array.from({ length: 48 }, (_, i) => (i > 0 && i % period === 0 ? 5.2 : 1.4));
      const info = analyzeExtendedCadence(scores);
      expect(info).not.toBeNull();
      expect(info!.period).toBe(period);
      expect(info!.confidencePct).toBeGreaterThanOrEqual(80);
    }
  });

  it("computes SSIM = 1.0 for identical frames and lower for inverted structure", () => {
    const a = makePatternImageData(64, 64, (x, y) => {
      const v = Math.round(128 + 80 * Math.sin(x * 0.25) * Math.cos(y * 0.25));
      return [v, v, v];
    });
    const shifted = makePatternImageData(64, 64, (x, y) => {
      const v = Math.min(255, Math.round(134 + 80 * Math.sin(x * 0.25) * Math.cos(y * 0.25)));
      return [v, v, v];
    });
    const inverted = makePatternImageData(64, 64, (x, y) => {
      const v = Math.round(128 - 80 * Math.sin(x * 0.25) * Math.cos(y * 0.25));
      return [v, v, v];
    });
    expect(computeSsim(a, a)).toBeCloseTo(1, 4);
    expect(computeSsim(a, shifted)).toBeGreaterThan(0.95);
    expect(computeSsim(a, inverted)).toBeLessThan(0.5);
    expect(computeSynthSsim(a, a, shifted)).toBeGreaterThan(0.97);
  });

  it("blends synthesized frame toward nearest anchor when blendStrength < 100%", () => {
    const synth = makePatternImageData(8, 8, () => [100, 100, 100]);
    const prev = makePatternImageData(8, 8, () => [200, 200, 200]);
    const next = makePatternImageData(8, 8, () => [0, 0, 0]);
    expect(blendFrameStrength(synth, prev, next, 0.4, 100)).toBe(synth);

    const bPrev = blendFrameStrength(synth, prev, next, 0.4, 70);
    // 100 * 0.7 + 200 * 0.3 = 130
    expect(bPrev.data[0]).toBe(130);

    const bNext = blendFrameStrength(synth, prev, next, 0.7, 70);
    // 100 * 0.7 + 0 * 0.3 = 70
    expect(bNext.data[0]).toBe(70);
  });

  it("aggregates full ClipTelemetry snapshot", () => {
    const lumas = Array.from({ length: 16 }, () => makeSolidLuma(120));
    lumas[5] = makeSolidLuma(1);
    const scores = Array.from({ length: 15 }, (_, i) => (i % 4 === 0 ? 4.5 : 1.5));
    const tel = buildClipTelemetry(lumas, scores);
    expect(tel.blackFrames.length).toBe(1);
    expect(tel.staticCamera).toBe(false);
    expect(tel.peakMotion).toBe(4.5);
  });
});

describe("nle-export.ts — Resolve CSV, CMX 3600 EDL, FCP XML & QA Markdown", () => {
  const markers: JumpMarker[] = [
    { afterIndex: 12, score: 4.1, cadenceAligned: false, kind: "drop", review: "approved" },
    { afterIndex: 24, score: 0.05, cadenceAligned: false, kind: "freeze", review: "flagged" },
    { afterIndex: 48, score: 3.3, cadenceAligned: true, kind: "cadence" },
  ];
  const cuts: SceneCut[] = [{ afterIndex: 36, mad: 38, histL1: 0.72, ncc: 0.12 }];

  it("exports color-coded, frame-sorted DaVinci Resolve CSV", () => {
    const csv = buildDaVinciResolveCsv(sampleMeta, markers, cuts);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("#,Record In,Record Out,Color,Name,Notes");
    expect(lines.length).toBe(5);
    expect(lines[1]).toContain("00:00:00:12,00:00:00:13,Red,Dropped frame f12");
    expect(lines[2]).toContain("00:00:01:00,00:00:01:01,Cyan,Freeze f24");
    expect(lines[3]).toContain("00:00:01:12,00:00:01:13,Cream,Scene cut f36");
    expect(lines[4]).toContain("00:00:02:00,00:00:02:01,Yellow,Cadence hitch f48");
  });

  it("exports valid CMX 3600 EDL with * LOC: marker records", () => {
    const edl = buildCmx3600Edl(sampleMeta, markers, cuts);
    expect(edl).toContain("FCM: NON-DROP FRAME");
    expect(edl).toContain("* LOC: 00:00:00:12 RED Dropped frame f12");
    expect(edl).toContain("* LOC: 00:00:01:00 CYAN Freeze f24");
    expect(edl).toContain("* LOC: 00:00:01:12 CREAM Scene cut f36");
  });

  it("exports valid XMEML v4 markers with NTSC flag and XML escaping", () => {
    const xml24 = buildFcpXmlMarkers(sampleMeta, markers, cuts, 24);
    expect(xml24).toContain('<xmeml version="4">');
    expect(xml24).toContain("<ntsc>FALSE</ntsc>");
    expect(xml24).toContain("&quot;clean&quot;");
    expect(xml24).toContain("<in>12</in>");

    const xml23976 = buildFcpXmlMarkers(sampleMeta, markers, cuts, 23.976);
    expect(xml23976).toContain("<ntsc>TRUE</ntsc>");
  });

  it("builds a clean Markdown QA report including Sharpness and SSIM", () => {
    const qa: PostRepairQa = {
      scoresAfter: [1.1, 1.0, 1.05],
      beforeCv: 0.42,
      afterCv: 0.08,
      beforePeak: 3.1,
      afterPeak: 1.09,
      softCount: 1,
      avgSharpRatio: 0.94,
      avgSsim: 0.962,
    };
    const md = buildQaMarkdown({
      meta: sampleMeta,
      taskMode: "cadence",
      quality: "rife426",
      markerCount: 3,
      repairedCount: 14,
      sceneCutCount: 1,
      qa,
    });
    expect(md).toContain("### Dropstitch QA Report");
    expect(md).toContain("0.42");
    expect(md).toContain("0.08");
    expect(md).toContain("0.94×");
    expect(md).toContain("0.962");
  });
});

describe("project.ts — .dropstitch.json round-trip & schema validation", () => {
  it("serializes and parses markers, overrides, review state, scrub, and cell nudges", () => {
    const markers: JumpMarker[] = [
      {
        afterIndex: 18,
        score: 4.5,
        cadenceAligned: true,
        kind: "drop",
        midCountOverride: 3,
        review: "approved",
      },
    ];
    const nudges = new Map<number, CellNudge>([
      [18, { dStart: -1, dEnd: 1 }],
      [40, { dStart: 0, dEnd: 0 }],
    ]);
    const json = serializeProject(
      sampleMeta,
      {
        taskMode: "both",
        freezeMode: "fill",
        repairMode: "midframe",
        quality: "rife426",
        backendPref: "auto",
        threshold: 2.6,
        cadence: "auto",
        customPeriod: 24,
        scanPreset: "hybrid",
        skipSceneCuts: true,
        nativeRes: true,
        ensemble: true,
        midCount: 1,
        blackCount: 1,
        dropStyle: "seam",
        autoGate: false,
        colorMatch: true,
        blendStrength: 85,
        exportQuality: "master",
        fullRes: true,
        muteAudio: false,
      },
      markers,
      { from: 10, to: 80 },
      nudges,
    );

    const parsed = parseProject(json);
    expect(parsed.schema).toBe("dropstitch-project");
    expect(parsed.markers[0]?.midCountOverride).toBe(3);
    expect(parsed.markers[0]?.review).toBe("approved");
    expect(parsed.scrub).toEqual({ from: 10, to: 80 });
    expect(parsed.settings.blendStrength).toBe(85);
    expect(parsed.settings.dropStyle).toBe("seam");
    expect(parsed.settings.autoGate).toBe(false);
    expect(parsed.cellNudges["18"]).toEqual({ dStart: -1, dEnd: 1 });
    expect(parsed.cellNudges["40"]).toBeUndefined();
  });

  it("rejects malformed JSON and unrecognized schemas cleanly", () => {
    expect(() => parseProject("{broken")).toThrow(/Invalid JSON/i);
    expect(() => parseProject(JSON.stringify({ schema: "other", version: 9 }))).toThrow(
      /Unrecognized file format/i,
    );
  });
});

describe("prefs.ts — localStorage persistence & model benchmark history", () => {
  const originalLs = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLs,
      configurable: true,
      writable: true,
    });
  });

  it("persists preferences, smooths model benchmarks via EMA, and resets to defaults", () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      configurable: true,
      writable: true,
    });

    expect(loadPrefs().quality).toBe(DEFAULT_PREFS.quality);
    savePrefs({ quality: "amt", blendStrength: 85, chimeOnDone: true });
    const loaded = loadPrefs();
    expect(loaded.quality).toBe("amt");
    expect(loaded.blendStrength).toBe(85);
    expect(loaded.chimeOnDone).toBe(true);

    const b1 = recordModelBenchmark("rife426", 100, "webgpu", 1280);
    expect(b1.rife426?.ms).toBe(100);
    const b2 = recordModelBenchmark("rife426", 200, "webgpu", 1280);
    // EMA: 100 * 0.65 + 200 * 0.35 = 135
    expect(b2.rife426?.ms).toBe(135);

    const afterReset = resetPrefs();
    expect(afterReset.quality).toBe("rife426");
    expect(Object.keys(loadPrefs().benchmarks).length).toBe(0);
  });
});

describe("cadence.ts — manual per-cell anchor nudging", () => {
  it("expands or shifts cell anchor boundaries via CellNudge while respecting scene cuts", () => {
    const scores = [2.0, 2.0, 2.0, 2.0, 3.8, 1.1, 1.1, 2.0, 2.0, 2.0];
    const base = buildCadenceCells(scores, [4], scores.length + 1);
    expect(base.length).toBe(1);
    const origStart = base[0]!.start;
    const origEnd = base[0]!.end;

    const nudges = new Map<number, CellNudge>([[4, { dStart: -1, dEnd: 1 }]]);
    const nudged = buildCadenceCells(
      scores,
      [4],
      scores.length + 1,
      undefined,
      undefined,
      undefined,
      nudges,
    );
    expect(nudged[0]!.start).toBe(origStart - 1);
    expect(nudged[0]!.end).toBe(origEnd + 1);

    // Scene cut right after origEnd must block expanding end across the cut
    const guarded = buildCadenceCells(
      scores,
      [4],
      scores.length + 1,
      new Set([origEnd]),
      undefined,
      undefined,
      nudges,
    );
    expect(guarded[0]!.end).toBe(origEnd);
  });
});

describe("client-review-export.ts — Before / After synchronization across insert, replace & remove", () => {
  it("emits inserted midframes in After while holding Before on the pre-jump anchor and re-syncing cleanly", () => {
    const repaired = new Map<number, { length: number }>([
      [1, { length: 1 }],
      [3, { length: 2 }],
    ]);
    const steps = buildClientReviewSteps(0, 4, repaired, new Set(), new Set());
    expect(steps).toEqual([
      { beforeIndex: 0, after: { kind: "orig", index: 0 }, labelFrame: 0 },
      { beforeIndex: 1, after: { kind: "orig", index: 1 }, labelFrame: 1 },
      { beforeIndex: 1, after: { kind: "ins", afterIndex: 1, midIndex: 0 }, labelFrame: 1 },
      { beforeIndex: 2, after: { kind: "orig", index: 2 }, labelFrame: 2 },
      { beforeIndex: 3, after: { kind: "orig", index: 3 }, labelFrame: 3 },
      { beforeIndex: 3, after: { kind: "ins", afterIndex: 3, midIndex: 0 }, labelFrame: 3 },
      { beforeIndex: 3, after: { kind: "ins", afterIndex: 3, midIndex: 1 }, labelFrame: 3 },
      { beforeIndex: 4, after: { kind: "orig", index: 4 }, labelFrame: 4 },
    ]);
  });

  it("handles replaced frames (seam / cadence / freeze fill) and removed freeze duplicates", () => {
    const replacedSteps = buildClientReviewSteps(0, 2, new Map(), new Set([1]), new Set());
    expect(replacedSteps[1]).toEqual({
      beforeIndex: 1,
      after: { kind: "rep", index: 1 },
      labelFrame: 1,
    });

    const removedSteps = buildClientReviewSteps(0, 3, new Map(), new Set(), new Set([1]));
    expect(removedSteps).toEqual([
      { beforeIndex: 0, after: { kind: "orig", index: 0 }, labelFrame: 0 },
      { beforeIndex: 1, after: { kind: "orig", index: 2 }, labelFrame: 1 },
      { beforeIndex: 2, after: { kind: "orig", index: 3 }, labelFrame: 2 },
      { beforeIndex: 3, after: { kind: "orig", index: 3 }, labelFrame: 3 },
    ]);
  });
});

describe("qa.ts — post-repair scoresAfter curve for mixed replace+insert and freeze-remove", () => {
  it("updates scoresAfter for both filled freezes (replaced) and inserted midframes (repaired)", () => {
    // 5 frames of 8x8 luma: [0, 20, 20(freeze), 60, 100(skip)]
    const lumas = [0, 20, 20, 60, 100].map((v) => makeSolidLuma(v, 8 * 8));
    const origScores = [20, 0, 40, 40];
    const replaced = new Map<number, ImageData>([
      [2, makePatternImageData(8, 8, () => [40, 40, 40])],
    ]);
    const repaired = new Map<number, ImageData[]>([
      [3, [makePatternImageData(8, 8, () => [80, 80, 80])]],
    ]);
    const qa = computePostRepairQa(lumas, origScores, repaired, replaced, new Set(), 8, 8, new Map());
    expect(qa).not.toBeNull();
    // Every step in [0 -> 20 -> 40 -> 60 -> 80 -> 100] is now ~20!
    for (const s of qa!.scoresAfter) {
      expect(s).toBeCloseTo(20, 0);
    }
  });

  it("bridges removed duplicate freeze notches cleanly in scoresAfter", () => {
    // Inserted duplicate at index 2: [0, 20, 20(dup), 40, 60]
    const lumas = [0, 20, 20, 40, 60].map((v) => makeSolidLuma(v, 8 * 8));
    const origScores = [20, 0, 20, 20];
    const qa = computePostRepairQa(
      lumas,
      origScores,
      new Map(),
      new Map(),
      new Set([2]),
      8,
      8,
      new Map(),
    );
    expect(qa).not.toBeNull();
    for (const s of qa!.scoresAfter) {
      expect(s).toBeCloseTo(20, 0);
    }
  });

  it("prunes replaced, repaired, and removed frame keys when markers are deleted in Studio", () => {
    const scores = [12, 12, 0.02, 24, 12, 12, 12, 12, 12, 26, 12, 12, 12, 12];
    const mFreeze: JumpMarker = { afterIndex: 3, score: 0.02, cadenceAligned: false, kind: "freeze" };
    const mDrop: JumpMarker = { afterIndex: 9, score: 26, cadenceAligned: false, kind: "drop" };

    // Both mode with freeze=fill + drop=seam owns replaced slots for both f3 and seam cell around f9
    const fullBoth = computeActiveOutputKeys({
      taskMode: "both",
      dropStyle: "seam",
      freezeMode: "fill",
      midCount: 1,
      markers: [mFreeze, mDrop],
      scores,
      frameCount: scores.length + 1,
    });
    expect(fullBoth.replacedKeys.has(3)).toBe(true);
    expect(fullBoth.replacedKeys.has(9)).toBe(true);

    // Deleting mFreeze drops f3 from replacedKeys while keeping seam slots around f9
    const afterDeleteFreeze = computeActiveOutputKeys({
      taskMode: "both",
      dropStyle: "seam",
      freezeMode: "fill",
      midCount: 1,
      markers: [mDrop],
      scores,
      frameCount: scores.length + 1,
    });
    expect(afterDeleteFreeze.replacedKeys.has(3)).toBe(false);
    expect(afterDeleteFreeze.replacedKeys.has(9)).toBe(true);

    // Deleting all markers clears all output sets
    const empty = computeActiveOutputKeys({
      taskMode: "both",
      dropStyle: "seam",
      freezeMode: "remove",
      midCount: 1,
      markers: [],
      scores,
      frameCount: scores.length + 1,
    });
    expect(empty.repairedKeys.size).toBe(0);
    expect(empty.replacedKeys.size).toBe(0);
    expect(empty.removedKeys.size).toBe(0);
  });
});
