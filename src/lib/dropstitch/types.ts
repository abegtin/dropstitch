export type CadenceMode = "auto" | "off" | "3" | "4" | "5" | "6" | "12" | "24" | "40" | "custom";

export type ScanPreset = "hybrid" | "cadence" | "strict" | "vote";

/** Curated active VFI models — legacy low-quality flow modes and superseded RIFE 4.7 removed. */
export type Quality = "rife426" | "rife425" | "amt" | "rife" | "dis";

export type RepairMode = "midframe" | "black";

export type TaskMode = "drops" | "freezes" | "cadence" | "both";

export type FreezeMode = "fill" | "remove";

export type DropRepairStyle = "insert" | "seam";

export type RepeatKind = "held" | "held-drop" | "inserted";

export type ExportCodec = "auto" | "avc" | "hevc" | "av1" | "vp9";

export type ReviewSpeed = 1 | 0.5 | 0.25;

export type WebGpuCanaryStatus = "untested" | "verified" | "failed";

export type ComputeBackendPref = "auto" | "webgpu" | "wasm-mt" | "wasm-st";

export type ActiveBackend = "webgpu" | "wasm-mt" | "wasm-st" | "dis";

export type ExportQuality = "master" | "high" | "compact";

export type WorkspaceMode = "repair" | "compare";

export type UiMode = "auto" | "studio";

export type ThemeMode = "light" | "dark";

export type StageViewMode = "single" | "wipe" | "sbs" | "diff" | "onion" | "blink";

export type WipeOrientation = "vertical" | "horizontal";

export type GuideMode = "off" | "thirds" | "crosshair" | "safe";

export type TimecodeFormat = "frames" | "smpte" | "seconds";

export type PlaybackSpeed = 0.1 | 0.25 | 0.5 | 1 | 2;

export type DiffGain = 2 | 4 | 8 | 16;

export type FilmstripFilter = "all" | "marked" | "warnings";

export type FilmstripSize = "s" | "m" | "l";

export type ScoreGraphMode = "mad" | "zscore";

export type MarkerReviewStatus = "unreviewed" | "approved" | "flagged";

export type QualityPresetId = "draft" | "balanced" | "master";

export type BlendStrength = 100 | 85 | 70;

export type ClientReviewLayout = "wipe" | "sbs";

export type FrameOriginTag = "ORIGINAL" | "SYNTHESIZED" | "COPIED" | "INSERTED" | "REMOVED";

export interface JumpMarker {
  afterIndex: number;
  score: number;
  cadenceAligned: boolean;
  kind?: "drop" | "freeze" | "cadence";
  cell?: { start: number; end: number };
  /** Optional per-marker override for Drops midframe count (1–4). */
  midCountOverride?: number;
  /** Optional review workflow status. */
  review?: MarkerReviewStatus;
}

export interface SceneCut {
  afterIndex: number;
  mad: number;
  histL1: number;
  ncc: number;
  rgbHistL1?: number;
}

export interface FreezeRun {
  keep: number;
  extras: number[];
  next: number;
  /** 3-way classification: held (exit jumps ~2x), held-drop (exit > extras), inserted (extra copy, exit ~1x). */
  kind?: RepeatKind;
  lostFrames?: number;
}

export interface CadenceSlot {
  /** Output timeline index (same as source index; duration unchanged). */
  outIndex: number;
  /** Lower bracketing source frame index. */
  a: number;
  /** Upper bracketing source frame index (usually a + 1). */
  b: number;
  /** Interpolation fraction in [0, 1] between a and b. */
  t: number;
  /** Continuous source coordinate u = a + t. */
  u: number;
}

export interface CadenceCell {
  /** Clean anchor frame index before the hitch (kept 1:1). */
  start: number;
  /** Clean anchor frame index after the hitch (kept 1:1). */
  end: number;
  /** Marked spike pair indices inside [start, end - 1]. */
  spikes: number[];
  /** Interior output frames to synthesize/re-sample (strictly inside start..end). */
  slots: CadenceSlot[];
}

export interface CellNudge {
  dStart: number;
  dEnd: number;
}

export interface VfrInfo {
  isVfr: boolean;
  jitterPct: number;
  minFps: number;
  maxFps: number;
}

export interface BlackFlashAnomaly {
  index: number;
  kind: "black" | "flash";
  meanLuma: number;
}

export interface FlickerStats {
  score: number;
  severity: "none" | "mild" | "strong";
  peakDelta: number;
}

export interface ExtendedCadenceInfo {
  period: number;
  phase: number;
  confidencePct: number;
  phaseShifting: boolean;
}

export interface AnovaGridResult {
  period: number;
  amplitude: number;
  fStat: number;
  phaseAdvances: number[];
}

export interface ClipTelemetry {
  blackFrames: BlackFlashAnomaly[];
  flashFrames: BlackFlashAnomaly[];
  flicker: FlickerStats;
  staticCamera: boolean;
  medianMotion: number;
  peakMotion: number;
  extendedCadence: ExtendedCadenceInfo | null;
  limitedAnimation?: boolean;
  flatness?: number;
  anovaGrid?: AnovaGridResult | null;
  grainFreezesDetected?: boolean;
}

export interface ClipDiagnosis {
  recommendedMode: TaskMode;
  headline: string;
  detail: string;
  inferredPeriod: number | null;
  counts: {
    drops: number;
    freezes: number;
    freezeRuns: number;
    cadenceCells: number;
    cadenceSynthFrames: number;
    sceneCuts: number;
    blackFrames?: number;
    flashFrames?: number;
  };
  vfr?: VfrInfo;
  telemetry?: ClipTelemetry;
}

export interface FrameQaInfo {
  sharpRatio: number;
  ssim?: number;
  softWarning: boolean;
  /** True when Post-Gate rejected a warped/corrupted synthesized frame and kept the nearest original. */
  gated?: boolean;
  /** True when synthesized frame looks like a double-exposure ghost cross-fade rather than warped motion. */
  ghostWarning?: boolean;
  postResidualRatio?: number;
  backend: ActiveBackend;
  quality: Quality;
  ms: number;
  /** Settings fingerprint used to produce this frame so changed models/options never mix silently. */
  settingsSig?: string;
}

export interface PostRepairQa {
  scoresAfter: number[];
  beforeCv: number;
  afterCv: number;
  beforePeak: number;
  afterPeak: number;
  p90Before?: number;
  p90After?: number;
  thirdHitchBefore?: number;
  thirdHitchAfter?: number;
  avgSharpRatio: number | null;
  avgSsim: number | null;
  softCount: number;
  gatedCount?: number;
  ghostCount?: number;
  verdict?: "clean" | "improved" | "unchanged" | "warning";
}

/** Saved in-memory render pass for direct A/B wipe comparison between models or settings. */
export interface RepairTake {
  id: string;
  label: string;
  quality: Quality;
  taskMode: TaskMode;
  createdAt: number;
  repaired: Map<number, ImageData[]>;
  replaced: Map<number, ImageData>;
  removed: Set<number>;
  frameQa: Map<number, FrameQaInfo>;
  avgSharpRatio: number | null;
  frameCount: number;
}

export interface ModelLoadProgress {
  stage: "download" | "compile";
  kind: string;
  backend: string;
  loaded?: number;
  total?: number;
}

export interface DetectOptions {
  threshold: number;
  cadence: CadenceMode;
  customPeriod: number;
  preset?: ScanPreset;
  skipSceneCuts?: boolean;
}

export interface DetectResult {
  scores: number[];
  median: number;
  markers: JumpMarker[];
  sceneCuts: SceneCut[];
  inferredPeriod: number | null;
  frameCount: number;
}

export interface ClipColorSpace {
  primaries?: string | null;
  transfer?: string | null;
  matrix?: string | null;
  fullRange?: boolean | null;
}

export interface ClipMeta {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  frameCount: number;
  source: "file";
  codec?: string;
  vfr?: VfrInfo;
  colorSpace?: ClipColorSpace;
  rotation?: number;
}

export interface AnalysisFrame {
  luma: Uint8Array;
  thumb: ImageData;
}

export interface ToastItem {
  id: number;
  message: string;
  tone?: "info" | "ok" | "warn" | "error";
}
