import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardCopy,
  Columns2,
  Command,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  PictureInPicture2,
  Scissors,
  Sun,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FileOpen } from "@/components/dropstitch/FileOpen";
import { ScoreGraph } from "@/components/dropstitch/ScoreGraph";
import { Filmstrip } from "@/components/dropstitch/Filmstrip";
import { IdleView } from "@/components/dropstitch/IdleView";
import { FrameInspector } from "@/components/dropstitch/FrameInspector";
import { TriageBanner } from "@/components/dropstitch/TriageBanner";
import { ModelManagerModal } from "@/components/dropstitch/ModelManagerModal";
import { SidebarPanels, type InspectorTab } from "@/components/dropstitch/SidebarPanels";
import {
  AutoRepairPanel,
  type AutoQualityPreset,
} from "@/components/dropstitch/AutoRepairPanel";
import { GraphLegend, HelpOverlay } from "@/components/dropstitch/HelpOverlay";
import { Restoring } from "@/components/dropstitch/UiPrimitives";
import { GlobalDropOverlay, isVideoFile } from "@/components/dropstitch/GlobalDropOverlay";
import {
  StageMonitor,
  type StageMonitorHandle,
  type StageSourceOption,
} from "@/components/dropstitch/StageMonitor";
import {
  CompareWorkspace,
  type CompareClipItem,
} from "@/components/dropstitch/CompareWorkspace";
import { CommandPalette, type PaletteAction } from "@/components/dropstitch/CommandPalette";
import { ToastStack } from "@/components/dropstitch/ToastStack";
import { GoToFrameModal } from "@/components/dropstitch/GoToFrameModal";
import { ClipTelemetryModal } from "@/components/dropstitch/ClipTelemetryModal";
import { MarkersPanel } from "@/components/dropstitch/MarkersPanel";
import { detectBoth, detectFreezes, detectJumps, extrasToRuns } from "@/lib/dropstitch/detect";
import {
  buildCadenceCells,
  buildSeamCellsForDrops,
  detectCadencePulsation,
  estimateCadenceGain,
} from "@/lib/dropstitch/cadence";
import { planFreezeFillOrder } from "@/lib/dropstitch/freeze-fill";
import {
  computeActiveOutputKeys,
  computePostRepairQa,
  computeSharpnessRatio,
  computeSteadyEta,
  diagnoseClip,
  evaluatePostGate,
} from "@/lib/dropstitch/qa";
import { blendFrameStrength, computeSynthSsim } from "@/lib/dropstitch/diagnostics";
import {
  betweenMarks,
  makeBlackFrames,
  probeComputeCapabilities,
  repairMarkerDetailed,
  resetAiWorker,
  rifeKind,
  setBackgroundWork,
  stopInterpWorker,
  yieldToUi,
} from "@/lib/dropstitch/engine";
import { qualityDisplayName } from "@/lib/dropstitch/model-cache";
import { clearStashedClip, loadStashedClip, stashClip } from "@/lib/dropstitch/clip-stash";
import { dlog, installCrashHooks, sessionLogText } from "@/lib/dropstitch/debug-log";
import { clearSnap, readSnap, writeSnap, type SessionSnap } from "@/lib/dropstitch/snap";
import {
  formatTimecode,
  nextTimecodeFormat,
  smpteTimecode,
} from "@/lib/dropstitch/format";
import {
  loadPrefs,
  recordModelBenchmark,
  resetPrefs,
  savePrefs,
  type ModelBenchmark,
} from "@/lib/dropstitch/prefs";
import { playCompletionChime } from "@/lib/dropstitch/audio-chime";
import { acquireWakeLock, releaseWakeLock } from "@/lib/dropstitch/wake-lock";
import {
  buildCmx3600Edl,
  buildDaVinciResolveCsv,
  buildFcpXmlMarkers,
  buildQaMarkdown,
} from "@/lib/dropstitch/nle-export";
import { parseProject, serializeProject } from "@/lib/dropstitch/project";
import {
  buildClientReviewSteps,
  drawClientReviewFrame,
} from "@/lib/dropstitch/client-review-export";
import type {
  ActiveBackend,
  BlendStrength,
  CadenceMode,
  CellNudge,
  ClientReviewLayout,
  ClipDiagnosis,
  ClipMeta,
  ComputeBackendPref,
  DropRepairStyle,
  ExportCodec,
  ExportQuality,
  FilmstripSize,
  FrameOriginTag,
  FrameQaInfo,
  FreezeMode,
  GuideMode,
  JumpMarker,
  MarkerReviewStatus,
  ModelLoadProgress,
  PlaybackSpeed,
  Quality,
  QualityPresetId,
  RepairMode,
  RepairTake,
  ReviewSpeed,
  ScanPreset,
  SceneCut,
  StageViewMode,
  TaskMode,
  ThemeMode,
  TimecodeFormat,
  ToastItem,
  UiMode,
  WorkspaceMode,
} from "@/lib/dropstitch/types";
import { canaryKeyFor, type ComputeCapabilities } from "@/lib/dropstitch/rife";
import {
  extractAnalysisFromFile,
  extractAnalysisSeek,
  fitSize,
  grabSampleFrame,
  grabSeekFrame,
  loadVideo,
  MAX_SOURCE_EDGE,
  streamPreviewRange,
  streamSampleFrames,
  type FileSession,
} from "@/lib/dropstitch/extract";
import {
  drawImageScaled,
  encodeStreamedMp4,
  probeSupportedExportCodecs,
  type FrameFeeder,
  type SupportedCodecs,
} from "@/lib/dropstitch/export-mp4";
import { encodeStreamedSequence, type SequenceFormat } from "@/lib/dropstitch/export-sequence";
import { saveBlobFile } from "@/lib/dropstitch/save-file";
import { buildTimelineSlots } from "@/lib/dropstitch/timeline";
import {
  closeProgressPip,
  openProgressPip,
  pipSupported,
  syncProgressPipTheme,
  updateProgressPip,
} from "@/lib/dropstitch/pip";

type Phase = "idle" | "reading" | "ready" | "repairing" | "exporting";

function thumbUrl(img: ImageData): string {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(img, 0, 0);
  return c.toDataURL("image/jpeg", 0.86);
}

function paint(canvas: HTMLCanvasElement | null, img: ImageData | null) {
  if (!canvas || !img) return;
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")!.putImageData(img, 0, 0);
}

const MAX_RAM_PREVIEW_CACHE = 360;
const MAX_SAVED_TAKES = 4;
const MAX_UNDO_HISTORY = 50;

function shouldMuteAudioForMode(
  mode: TaskMode,
  dStyle: DropRepairStyle,
  fMode: FreezeMode,
): boolean {
  return (
    (mode === "drops" && dStyle === "insert") ||
    (mode === "freezes" && fMode === "remove") ||
    (mode === "both" && (dStyle === "insert" || fMode === "remove"))
  );
}

export function DropstitchApp() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [workspace, setWorkspace] = useState<WorkspaceMode>("repair");
  const [theme, setTheme] = useState<ThemeMode>(initialPrefs.theme);
  const [uiMode, setUiMode] = useState<UiMode>(initialPrefs.uiMode);
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<ClipMeta | null>(null);
  const [lumas, setLumas] = useState<Uint8Array[]>([]);
  const [analysisDims, setAnalysisDims] = useState<{ w: number; h: number }>({ w: 160, h: 90 });
  const [thumbsRaw, setThumbsRaw] = useState<ImageData[]>([]);
  const [thumbSrc, setThumbSrc] = useState<string[]>([]);
  const [diagnosis, setDiagnosis] = useState<ClipDiagnosis | null>(null);
  const [triageDismissed, setTriageDismissed] = useState(false);
  const [markers, setMarkers] = useState<JumpMarker[]>([]);
  const [sceneCuts, setSceneCuts] = useState<SceneCut[]>([]);
  const [inferredPeriod, setInferredPeriod] = useState<number | null>(null);
  const [selected, setSelected] = useState(0);
  const [workW, setWorkW] = useState(0);
  const [workH, setWorkH] = useState(0);

  const [previewA, setPreviewA] = useState<ImageData | null>(null);
  const [previewB, setPreviewB] = useState<ImageData | null>(null);
  const [previewMid, setPreviewMid] = useState<ImageData | null>(null);
  const [compareOrig, setCompareOrig] = useState<ImageData | null>(null);

  const [repaired, setRepaired] = useState<Map<number, ImageData[]>>(new Map());
  const [replaced, setReplaced] = useState<Map<number, ImageData>>(new Map());
  const [removed, setRemoved] = useState<Set<number>>(() => new Set());
  const [frameQa, setFrameQa] = useState<Map<number, FrameQaInfo>>(new Map());
  const [failedMarks, setFailedMarks] = useState<Set<number>>(() => new Set());
  const [cellNudges, setCellNudges] = useState<Map<number, CellNudge>>(new Map());

  // Render Takes
  const [outputQuality, setOutputQuality] = useState<Quality>(initialPrefs.quality);
  const [outputMarksSig, setOutputMarksSig] = useState<string>("");
  const thresholdTimerRef = useRef<number | null>(null);
  const suppressPlayheadSyncRef = useRef(false);
  const [takes, setTakes] = useState<RepairTake[]>([]);
  const [stageView, setStageView] = useState<StageViewMode>("single");
  const [singleSide, setSingleSide] = useState<"a" | "b">("a");
  const [sourceA, setSourceA] = useState<string>("original");
  const [sourceB, setSourceB] = useState<string>("current");
  const [exportedClean, setExportedClean] = useState(true);

  // Two-file Compare workspace state
  const [compareA, setCompareA] = useState<CompareClipItem | null>(null);
  const [compareB, setCompareB] = useState<CompareClipItem | null>(null);

  // Studio preferences & settings
  const [fps, setFps] = useState(24);
  const [threshold, setThreshold] = useState(2.6);
  const [cadence, setCadence] = useState<CadenceMode>("auto");
  const [scanPreset, setScanPreset] = useState<ScanPreset>("hybrid");
  const [taskMode, setTaskMode] = useState<TaskMode>("drops");
  const [freezeMode, setFreezeMode] = useState<FreezeMode>("fill");
  const [skipSceneCuts, setSkipSceneCuts] = useState(true);
  const [customPeriod, setCustomPeriod] = useState(24);
  const [quality, setQuality] = useState<Quality>(initialPrefs.quality);
  const [backendPref, setBackendPref] = useState<ComputeBackendPref>(initialPrefs.backendPref);
  const [caps, setCaps] = useState<ComputeCapabilities | null>(null);
  const [benchmarks, setBenchmarks] = useState<Partial<Record<Quality, ModelBenchmark>>>(
    initialPrefs.benchmarks,
  );
  const [lastBackend, setLastBackend] = useState<{ backend: ActiveBackend; ms: number } | null>(
    null,
  );
  const [modelLoad, setModelLoad] = useState<ModelLoadProgress | null>(null);
  const [etaText, setEtaText] = useState<string | null>(null);
  const [repairMode, setRepairMode] = useState<RepairMode>("midframe");
  const [dropStyle, setDropStyle] = useState<DropRepairStyle>(initialPrefs.dropStyle);
  const [autoGate, setAutoGate] = useState(initialPrefs.autoGate);
  const [blackCount, setBlackCount] = useState(8);
  const [colorMatch, setColorMatch] = useState(initialPrefs.colorMatch);
  const [blendStrength, setBlendStrength] = useState<BlendStrength>(initialPrefs.blendStrength);
  const [skipAlreadyRepaired, setSkipAlreadyRepaired] = useState(initialPrefs.skipAlreadyRepaired);
  const [progress, setProgress] = useState(0);
  const [download, setDownload] = useState<{ url: string; name: string; blob: Blob } | null>(null);

  // Export options
  const [exportFilenameStem, setExportFilenameStem] = useState("");
  const [exportCodec, setExportCodec] = useState<ExportCodec>(initialPrefs.exportCodec);
  const [supportedCodecs, setSupportedCodecs] = useState<SupportedCodecs | null>(null);
  const [deband, setDeband] = useState(initialPrefs.deband);
  const [reviewSpeed, setReviewSpeed] = useState<ReviewSpeed>(initialPrefs.reviewSpeed);
  const [conformFps, setConformFps] = useState<number | null>(null);
  const [trimToSelection, setTrimToSelection] = useState(false);

  // UI & layout states
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("scan");
  const [playing, setPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<PlaybackSpeed>(initialPrefs.playSpeed);
  const [playLoop, setPlayLoop] = useState(true);
  const [timecodeFormat, setTimecodeFormat] = useState<TimecodeFormat>(initialPrefs.timecodeFormat);
  const [guides, setGuides] = useState<GuideMode>(initialPrefs.guides);
  const [filmstripSize, setFilmstripSize] = useState<FilmstripSize>(initialPrefs.filmstripSize);
  const [focusMode, setFocusMode] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [muteAudio, setMuteAudio] = useState(true);
  const [exportQuality, setExportQuality] = useState<ExportQuality>(initialPrefs.exportQuality);
  const [bgWork, setBgWork] = useState(initialPrefs.bgWork);
  const [pipOn, setPipOn] = useState(initialPrefs.pipOn);
  const [wakeLockEnabled, setWakeLockEnabled] = useState(initialPrefs.wakeLockEnabled);
  const [chimeOnDone, setChimeOnDone] = useState(initialPrefs.chimeOnDone);
  const [scrub, setScrub] = useState<{ from: number; to: number } | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [filmJumpSeq, setFilmJumpSeq] = useState(0);

  // Modals & Toasts
  const [helpOpen, setHelpOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [peek, setPeek] = useState<"a" | "b" | "mid" | null>(null);
  const [peekZoom, setPeekZoom] = useState<1 | 2>(1);

  const [scores, setScores] = useState<number[]>([]);
  const [undoStack, setUndoStack] = useState<{ markers: JumpMarker[]; selected: number }[]>([]);
  const [redoStack, setRedoStack] = useState<{ markers: JumpMarker[]; selected: number }[]>([]);
  const [fullRes, setFullRes] = useState(initialPrefs.fullRes);
  const [nativeRes, setNativeRes] = useState(initialPrefs.nativeRes);
  const [ensemble, setEnsemble] = useState(initialPrefs.ensemble);
  const [midCount, setMidCount] = useState(1);
  const [elapsed, setElapsed] = useState(0);
  const [booting, setBooting] = useState(true);

  const sourceFileRef = useRef<File | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionRef = useRef<FileSession | null>(null);
  const previewCacheRef = useRef<Map<number, ImageData>>(new Map());
  const stageRef = useRef<StageMonitorHandle>(null);
  const zoomRef = useRef<HTMLCanvasElement>(null);
  const filmRef = useRef<HTMLDivElement>(null);
  const toastIdRef = useRef(0);

  const playingRef = useRef(false);
  const playSpeedRef = useRef(playSpeed);
  const playLoopRef = useRef(playLoop);
  const repairedRef = useRef(repaired);
  const replacedRef = useRef(replaced);
  const removedRef = useRef(removed);
  const takesRef = useRef(takes);
  const sourceARef = useRef(sourceA);
  const sourceBRef = useRef(sourceB);
  const stageViewRef = useRef(stageView);
  const singleSideRef = useRef(singleSide);
  const uiModeRef = useRef(uiMode);

  playSpeedRef.current = playSpeed;
  playLoopRef.current = playLoop;
  repairedRef.current = repaired;
  replacedRef.current = replaced;
  removedRef.current = removed;
  takesRef.current = takes;
  sourceARef.current = sourceA;
  sourceBRef.current = sourceB;
  stageViewRef.current = stageView;
  singleSideRef.current = singleSide;
  uiModeRef.current = uiMode;

  const cancelRef = useRef(false);
  const loadSeqRef = useRef(0);
  const recoveredRef = useRef(false);
  const loadFromFileRef = useRef<(file: File) => Promise<void>>(async () => {});
  const keepSnapRef = useRef<SessionSnap | null>(null);

  const pushToast = useCallback((message: string, tone: ToastItem["tone"] = "info") => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  // Sync Light/Dark theme attribute, mobile browser chrome color, and open PiP progress pop-up
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#101113" : "#f3f4f6");
    }
    syncProgressPipTheme();
  }, [theme]);

  // Persist user preferences in localStorage
  useEffect(() => {
    savePrefs({
      theme,
      uiMode,
      quality,
      backendPref,
      nativeRes,
      ensemble,
      colorMatch,
      blendStrength,
      dropStyle,
      autoGate,
      skipAlreadyRepaired,
      exportQuality,
      exportCodec,
      deband,
      reviewSpeed,
      fullRes,
      timecodeFormat,
      playSpeed,
      guides,
      filmstripSize,
      chimeOnDone,
      wakeLockEnabled,
      bgWork,
      pipOn,
    });
  }, [
    theme,
    uiMode,
    quality,
    backendPref,
    nativeRes,
    ensemble,
    colorMatch,
    blendStrength,
    dropStyle,
    autoGate,
    skipAlreadyRepaired,
    exportQuality,
    exportCodec,
    deband,
    reviewSpeed,
    fullRes,
    timecodeFormat,
    playSpeed,
    guides,
    filmstripSize,
    chimeOnDone,
    wakeLockEnabled,
    bgWork,
    pipOn,
  ]);

  // Probe cross-OS WebCodecs export codec support for current clip dimensions
  useEffect(() => {
    let active = true;
    void probeSupportedExportCodecs(meta?.width ?? 1920, meta?.height ?? 1080).then((res) => {
      if (active) setSupportedCodecs(res);
    });
    return () => {
      active = false;
    };
  }, [meta?.width, meta?.height]);

  const handleResetPrefs = () => {
    const d = resetPrefs();
    setTheme(d.theme);
    setUiMode(d.uiMode);
    setQuality(d.quality);
    setBackendPref(d.backendPref);
    setNativeRes(d.nativeRes);
    setEnsemble(d.ensemble);
    setColorMatch(d.colorMatch);
    setBlendStrength(d.blendStrength);
    setDropStyle(d.dropStyle);
    setAutoGate(d.autoGate);
    setSkipAlreadyRepaired(d.skipAlreadyRepaired);
    setExportQuality(d.exportQuality);
    setExportCodec(d.exportCodec);
    setDeband(d.deband);
    setReviewSpeed(d.reviewSpeed);
    setFullRes(d.fullRes);
    setTimecodeFormat(d.timecodeFormat);
    setPlaySpeed(d.playSpeed);
    setGuides(d.guides);
    setFilmstripSize(d.filmstripSize);
    setChimeOnDone(d.chimeOnDone);
    setWakeLockEnabled(d.wakeLockEnabled);
    setBgWork(d.bgWork);
    setPipOn(d.pipOn);
    setBenchmarks({});
    pushToast("Preferences reset to studio defaults.", "ok");
  };

  // Clean up Compare object URLs safely
  const setCompareClipA = useCallback((file: File, label?: string) => {
    setCompareA((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file), label };
    });
  }, []);

  const setCompareClipB = useCallback((file: File, label?: string) => {
    setCompareB((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file), label };
    });
  }, []);

  const clearCompareSlot = useCallback((slot: "a" | "b") => {
    if (slot === "a") {
      setCompareA((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
    } else {
      setCompareB((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
    }
  }, []);

  const swapCompareSlots = useCallback(() => {
    setCompareA(compareB);
    setCompareB(compareA);
  }, [compareA, compareB]);

  useEffect(() => {
    return () => {
      if (compareA?.url) URL.revokeObjectURL(compareA.url);
      if (compareB?.url) URL.revokeObjectURL(compareB.url);
      void releaseWakeLock();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearOutputs = useCallback(() => {
    setRepaired(new Map());
    setReplaced(new Map());
    setRemoved(new Set());
    setFrameQa(new Map());
    setFailedMarks(new Set());
    setPreviewMid(null);
    setEtaText(null);
    setOutputMarksSig("");
    setExportedClean(true);
  }, []);

  const reset = useCallback(() => {
    const v = videoRef.current;
    if (v?.src?.startsWith("blob:")) URL.revokeObjectURL(v.src);
    videoRef.current = null;
    sourceFileRef.current = null;
    void sessionRef.current?.input.dispose();
    sessionRef.current = null;
    previewCacheRef.current.clear();
    cancelRef.current = true;
    loadSeqRef.current += 1;
    keepSnapRef.current = null;
    stopInterpWorker();
    void releaseWakeLock();
    void clearStashedClip().catch(() => {});
    clearSnap();
    dlog("reset");
    setBooting(false);
    setPhase("idle");
    setStatus("");
    setError(null);
    setMeta(null);
    setDiagnosis(null);
    setTriageDismissed(false);
    setLumas([]);
    setThumbsRaw([]);
    setThumbSrc([]);
    setMarkers([]);
    setSceneCuts([]);
    setInferredPeriod(null);
    setSelected(0);
    setPreviewA(null);
    setPreviewB(null);
    setPreviewMid(null);
    setCompareOrig(null);
    setRepaired(new Map());
    setReplaced(new Map());
    setRemoved(new Set());
    setFrameQa(new Map());
    setFailedMarks(new Set());
    setCellNudges(new Map());
    setTakes([]);
    setStageView("single");
    setSingleSide("a");
    setSourceA("original");
    setSourceB("current");
    setExportedClean(true);
    setConformFps(null);
    setTrimToSelection(false);
    setProgress(0);
    setScores([]);
    setUndoStack([]);
    setRedoStack([]);
    setScrub(null);
    setPlayhead(null);
    setEtaText(null);
    setModelLoad(null);
    setInspectorTab("scan");
    setPlaying(false);
    playingRef.current = false;
    if (download?.url) URL.revokeObjectURL(download.url);
    setDownload(null);
  }, [download]);

  /** True LRU-cached preview-resolution original frame getter. */
  const getOrig = useCallback(
    async (index: number): Promise<ImageData> => {
      const cache = previewCacheRef.current;
      const hit = cache.get(index);
      if (hit) {
        // Refresh recency for true LRU eviction
        cache.delete(index);
        cache.set(index, hit);
        return hit;
      }
      let img: ImageData;
      if (sessionRef.current) {
        img = await grabSampleFrame(sessionRef.current, index);
      } else {
        const video = videoRef.current;
        if (!video) throw new Error("No clip loaded.");
        img = await grabSeekFrame(video, index, fps, workW, workH);
      }
      if (cache.size >= MAX_RAM_PREVIEW_CACHE) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) cache.delete(oldestKey);
      }
      cache.set(index, img);
      return img;
    },
    [fps, workW, workH],
  );

  /** Full source frame up to 4K (4096px) for neural inference or export. */
  const getSourceOrig = useCallback(
    async (index: number, capEdge = MAX_SOURCE_EDGE): Promise<ImageData> => {
      if (sessionRef.current) {
        const s = sessionRef.current;
        const { w, h } = fitSize(s.width, s.height, capEdge);
        return grabSampleFrame(s, index, w, h);
      }
      const video = videoRef.current;
      if (!video) throw new Error("No clip loaded.");
      const { w, h } = fitSize(video.videoWidth, video.videoHeight, capEdge);
      return grabSeekFrame(video, index, fps, w, h);
    },
    [fps],
  );

  const applyDetect = useCallback(
    (
      nextLumas: Uint8Array[],
      opts?: {
        t?: number;
        c?: CadenceMode;
        p?: number;
        preset?: ScanPreset;
        mode?: TaskMode;
        skipCuts?: boolean;
        thumbs?: ImageData[];
        preserveOutputs?: boolean;
      },
    ) => {
      const t = opts?.t ?? threshold;
      const c = opts?.c ?? cadence;
      const p = opts?.p ?? customPeriod;
      const preset = opts?.preset ?? scanPreset;
      const mode = opts?.mode ?? taskMode;
      const skipCuts = opts?.skipCuts ?? skipSceneCuts;
      const thumbs = opts?.thumbs ?? thumbsRaw;
      const preserveOutputs = opts?.preserveOutputs ?? true;

      const detOpts = {
        threshold: t,
        cadence: c,
        customPeriod: p,
        preset,
        skipSceneCuts: skipCuts,
      };
      const result =
        mode === "freezes"
          ? detectFreezes(nextLumas, detOpts, thumbs)
          : mode === "cadence"
            ? detectCadencePulsation(nextLumas, detOpts, thumbs)
            : mode === "both"
              ? detectBoth(nextLumas, detOpts, thumbs)
              : detectJumps(nextLumas, detOpts, thumbs);

      if (preserveOutputs) {
        suppressPlayheadSyncRef.current = true;
      }
      setMarkers(result.markers);
      setSceneCuts(result.sceneCuts);
      setInferredPeriod(result.inferredPeriod);
      setScores(result.scores);
      setSelected((prev) =>
        preserveOutputs
          ? Math.min(prev, Math.max(0, result.markers.length - 1))
          : 0,
      );
      setCellNudges(new Map());
      if (!preserveOutputs) {
        clearOutputs();
      }

      const cutNote = result.sceneCuts.length
        ? ` · ${result.sceneCuts.length} cut${result.sceneCuts.length === 1 ? "" : "s"} ${skipCuts ? "ignored" : "shown"}`
        : "";
      if (mode === "cadence") {
        const cSet = skipCuts ? new Set(result.sceneCuts.map((sc) => sc.afterIndex)) : undefined;
        const cells = buildCadenceCells(
          result.scores,
          result.markers.map((m) => m.afterIndex),
          result.frameCount,
          cSet,
          nextLumas,
        );
        const synthN = cells.reduce(
          (acc, cell) => acc + cell.slots.filter((s) => s.a !== s.b).length,
          0,
        );
        setStatus(
          cells.length
            ? `${cells.length} cadence cell${cells.length === 1 ? "" : "s"} · ${synthN} frames to smooth${cutNote}`
            : `No cadence pulsation found — lower sensitivity${cutNote}`,
        );
      } else if (mode === "freezes") {
        const cSet = skipCuts ? new Set(result.sceneCuts.map((sc) => sc.afterIndex)) : undefined;
        const runs = extrasToRuns(
          result.markers.map((m) => m.afterIndex),
          result.frameCount,
          cSet,
        );
        setStatus(
          result.markers.length
            ? `${result.markers.length} duplicate frame${result.markers.length === 1 ? "" : "s"} · ${runs.length} hold${runs.length === 1 ? "" : "s"}${cutNote}`
            : `No freezes found${cutNote}`,
        );
      } else if (mode === "both") {
        const holds = result.markers.filter((m) => m.kind === "freeze").length;
        const jumpsN = result.markers.filter((m) => m.kind !== "freeze").length;
        setStatus(
          holds || jumpsN
            ? `${holds} freeze ${holds === 1 ? "copy" : "copies"} · ${jumpsN} skip${jumpsN === 1 ? "" : "s"}${cutNote}`
            : `No holds or skips found${cutNote}`,
        );
      } else {
        setStatus(
          result.markers.length
            ? `${result.markers.length} skip${result.markers.length === 1 ? "" : "s"}${
                result.inferredPeriod ? ` · ~${result.inferredPeriod}f cadence` : ""
              }${cutNote}`
            : `No jumps above threshold${cutNote}`,
        );
      }
      return result;
    },
    [threshold, cadence, customPeriod, scanPreset, taskMode, skipSceneCuts, thumbsRaw, clearOutputs],
  );

  const loadFromFile = useCallback(
    async (file: File) => {
      const seq = ++loadSeqRef.current;
      setWorkspace("repair");
      setError(null);
      setPhase("reading");
      setStatus("Decoding frames locally…");
      setProgress(0);
      setScrub(null);
      setPlayhead(null);
      setInspectorTab("scan");
      setTriageDismissed(false);
      setTakes([]);
      setCellNudges(new Map());
      setStageView("single");
      setSingleSide("a");
      setSourceA("original");
      setSourceB("current");
      setConformFps(null);
      setTrimToSelection(false);
      setExportFilenameStem(file.name.replace(/\.[^.]+$/, "") + "-dropstitch");
      previewCacheRef.current.clear();
      sourceFileRef.current = file;
      void stashClip(file).catch(() => {});
      dlog("load.start", { name: file.name, size: file.size, type: file.type });
      try {
        void sessionRef.current?.input.dispose();
        sessionRef.current = null;
        const decoded = await extractAnalysisFromFile(file, (d, t) => {
          if (loadSeqRef.current !== seq) return;
          setProgress(Math.min(1, d / Math.max(t, 1)));
          setStatus(`Decoding frames ${d}`);
        });
        if (loadSeqRef.current !== seq) {
          void decoded?.session.input.dispose();
          return;
        }

        const finish = (
          nextLumas: Uint8Array[],
          nextThumbs: ImageData[],
          usedFps: number,
          aw: number,
          ah: number,
          vfr?: ClipMeta["vfr"],
        ) => {
          setAnalysisDims({ w: aw, h: ah });
          const diag = diagnoseClip(nextLumas, nextThumbs, usedFps, vfr);
          setDiagnosis(diag);
          dlog("triage", diag);
          const restored = keepSnapRef.current;
          keepSnapRef.current = null;
          if (restored !== null) {
            const rMode = restored.taskMode ?? diag.recommendedMode;
            const rDrop = restored.dropStyle ?? dropStyle;
            const rFreeze = restored.freezeMode ?? freezeMode;
            setTaskMode(rMode);
            setMuteAudio(shouldMuteAudioForMode(rMode, rDrop, rFreeze));
            applyDetect(nextLumas, {
              t: restored.threshold,
              c: restored.cadence,
              p: restored.customPeriod,
              preset: restored.scanPreset,
              mode: rMode,
              skipCuts: restored.skipSceneCuts,
              thumbs: nextThumbs,
              preserveOutputs: false,
            });
            setMarkers(restored.markers);
            setSelected(
              Math.max(0, Math.min(restored.selected, Math.max(0, restored.markers.length - 1))),
            );
          } else {
            const autoMode = diag.recommendedMode;
            setTaskMode(autoMode);
            setMuteAudio(shouldMuteAudioForMode(autoMode, dropStyle, freezeMode));
            applyDetect(nextLumas, { mode: autoMode, thumbs: nextThumbs, preserveOutputs: false });
          }
          setPhase("ready");
        };

        if (decoded) {
          sessionRef.current = decoded.session;
          previewCacheRef.current = new Map(decoded.initialPreviews);
          setLumas(decoded.lumas);
          setThumbsRaw(decoded.thumbs);
          setThumbSrc(decoded.thumbs.map(thumbUrl));
          setWorkW(decoded.session.workW);
          setWorkH(decoded.session.workH);
          setFps(decoded.session.fps);
          setMeta({
            name: file.name,
            width: decoded.session.width,
            height: decoded.session.height,
            fps: decoded.session.fps,
            duration: decoded.lumas.length / decoded.session.fps,
            frameCount: decoded.lumas.length,
            source: "file",
            codec: decoded.session.codec,
            vfr: decoded.session.vfr,
            colorSpace: decoded.session.colorSpace,
            rotation: decoded.session.rotation,
          });
          finish(
            decoded.lumas,
            decoded.thumbs,
            decoded.session.fps,
            decoded.session.analysisW,
            decoded.session.analysisH,
            decoded.session.vfr,
          );
          return;
        }

        const video = await loadVideo(file);
        if (loadSeqRef.current !== seq) {
          if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src);
          return;
        }
        videoRef.current = video;
        const useFps = 24;
        const analysis = await extractAnalysisSeek(video, useFps, (d, t) => {
          if (loadSeqRef.current !== seq) return;
          setProgress(d / t);
          setStatus(`Reading frames ${d} / ${t} (seek fallback)`);
        });
        if (loadSeqRef.current !== seq) return;
        setLumas(analysis.lumas);
        setThumbsRaw(analysis.thumbs);
        setThumbSrc(analysis.thumbs.map(thumbUrl));
        setWorkW(analysis.workW);
        setWorkH(analysis.workH);
        setFps(useFps);
        setMeta({
          name: file.name,
          width: video.videoWidth,
          height: video.videoHeight,
          fps: useFps,
          duration: video.duration,
          frameCount: analysis.frameCount,
          source: "file",
        });
        finish(
          analysis.lumas,
          analysis.thumbs,
          useFps,
          analysis.analysisW,
          analysis.analysisH,
        );
      } catch (e) {
        if (loadSeqRef.current !== seq) return;
        dlog("load.fail", { message: e instanceof Error ? e.message : String(e) });
        setError(
          e instanceof Error
            ? e.message
            : "Could not read that video. Use MP4 (H.264) or ProRes 422/HQ/LT/Proxy (.mov).",
        );
        // Never leave the user trapped on an empty Reloading screen with meta set but lumas=[]
        if (!sessionRef.current && !videoRef.current) {
          clearSnap();
          setMeta(null);
          setLumas([]);
          setPhase("idle");
        } else {
          setPhase("ready");
        }
      }
    },
    [applyDetect, dropStyle, freezeMode],
  );

  loadFromFileRef.current = loadFromFile;

  const openComparePair = useCallback(
    (fileA: File, fileB: File) => {
      setError(null);
      setCompareClipA(fileA);
      setCompareClipB(fileB);
      setWorkspace("compare");
      pushToast(`Comparing ${fileA.name} vs ${fileB.name}`, "ok");
    },
    [setCompareClipA, setCompareClipB, pushToast],
  );

  const openCompareSlotFromDrop = useCallback(
    (slot: "a" | "b", file: File) => {
      setError(null);
      if (workspace === "repair" && slot === "b" && sourceFileRef.current) {
        setCompareClipA(sourceFileRef.current, `${sourceFileRef.current.name} (Active)`);
        setCompareClipB(file);
        setWorkspace("compare");
        pushToast(`Comparing active clip vs ${file.name}`, "ok");
        return;
      }
      if (slot === "a") setCompareClipA(file);
      else setCompareClipB(file);
      setWorkspace("compare");
    },
    [workspace, setCompareClipA, setCompareClipB, pushToast],
  );

  const loadRepairExportToCompare = useCallback(() => {
    if (!sourceFileRef.current || !download || download.name.endsWith(".zip")) return;
    const exportedFile = new File([download.blob], download.name, {
      type: download.blob.type || "video/mp4",
    });
    setCompareClipA(sourceFileRef.current, `${sourceFileRef.current.name} (Original)`);
    setCompareClipB(exportedFile, `${download.name} (Repaired)`);
    setWorkspace("compare");
  }, [download, setCompareClipA, setCompareClipB]);

  // Clipboard Paste (Cmd+V) video into Repair or Compare
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (!files?.length) return;
      const videos = Array.from(files).filter(isVideoFile);
      if (!videos.length) return;
      e.preventDefault();
      if (videos.length >= 2) {
        openComparePair(videos[0]!, videos[1]!);
      } else if (workspace === "compare") {
        if (!compareA) setCompareClipA(videos[0]!);
        else setCompareClipB(videos[0]!);
        pushToast(`Pasted ${videos[0]!.name} into Compare`, "ok");
      } else {
        void loadFromFile(videos[0]!);
        pushToast(`Pasted ${videos[0]!.name}`, "ok");
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [workspace, compareA, openComparePair, setCompareClipA, setCompareClipB, loadFromFile, pushToast]);

  // Undo / Redo helpers
  const commitMarkers = (nextMarkers: JumpMarker[], nextSelected = selected) => {
    setUndoStack((u) => [...u.slice(-(MAX_UNDO_HISTORY - 1)), { markers, selected }]);
    setRedoStack([]);
    setMarkers(nextMarkers);
    setSelected(Math.max(0, Math.min(nextMarkers.length - 1, nextSelected)));
  };

  const undoLast = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r.slice(-(MAX_UNDO_HISTORY - 1)), { markers, selected }]);
    setMarkers(last.markers);
    setSelected(last.selected);
  };

  const redoNext = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-(MAX_UNDO_HISTORY - 1)), { markers, selected }]);
    setMarkers(next.markers);
    setSelected(next.selected);
  };

  const cutSet = useMemo(
    () => (skipSceneCuts ? new Set(sceneCuts.map((c) => c.afterIndex)) : new Set<number>()),
    [skipSceneCuts, sceneCuts],
  );

  const cadenceCells = useMemo(() => {
    if (taskMode !== "cadence" || !meta) return [];
    return buildCadenceCells(
      scores,
      markers.map((m) => m.afterIndex),
      meta.frameCount,
      cutSet,
      lumas,
      analysisDims.w,
      cellNudges,
    );
  }, [taskMode, meta, scores, markers, cutSet, lumas, analysisDims.w, cellNudges]);

  const cadenceStats = useMemo(() => {
    if (taskMode !== "cadence" || !cadenceCells.length) return null;
    return estimateCadenceGain(scores, cadenceCells);
  }, [taskMode, cadenceCells, scores]);

  const seamCells = useMemo(() => {
    if ((taskMode !== "drops" && taskMode !== "both") || dropStyle !== "seam" || !meta) {
      return [];
    }
    const dropMarks = markers.filter((m) => m.kind !== "freeze");
    const midCounts = new Map<number, number>();
    for (const m of dropMarks) {
      midCounts.set(m.afterIndex, Math.max(1, Math.min(4, m.midCountOverride ?? midCount)));
    }
    return buildSeamCellsForDrops(
      scores,
      dropMarks.map((m) => m.afterIndex),
      meta.frameCount,
      cutSet,
      lumas,
      analysisDims.w,
      4,
      midCounts,
    );
  }, [taskMode, dropStyle, meta, scores, markers, midCount, cutSet, lumas, analysisDims.w]);

  const freezeRuns = useMemo(
    () =>
      extrasToRuns(
        markers.filter((m) => m.kind === "freeze").map((m) => m.afterIndex),
        meta?.frameCount ?? 0,
        cutSet,
        scores,
      ),
    [markers, meta?.frameCount, cutSet, scores],
  );

  const postRepairQa = useMemo(
    () =>
      computePostRepairQa(
        lumas,
        scores,
        repaired,
        replaced,
        removed,
        analysisDims.w,
        analysisDims.h,
        frameQa,
      ),
    [lumas, scores, repaired, replaced, removed, analysisDims.w, analysisDims.h, frameQa],
  );

  const current = markers[Math.min(selected, Math.max(0, markers.length - 1))];
  const currentRun = current
    ? freezeRuns.find((r) => r.extras.includes(current.afterIndex)) ?? null
    : null;
  const currentCell = current
    ? (taskMode === "cadence" ? cadenceCells : seamCells).find(
        (c) =>
          c.spikes.includes(current.afterIndex) ||
          (current.afterIndex >= c.start && current.afterIndex <= c.end),
      ) ?? null
    : null;

  const currentQa = useMemo(() => {
    if (!current) return null;
    if ((taskMode === "cadence" || dropStyle === "seam") && currentCell) {
      for (const s of currentCell.slots) {
        const q = frameQa.get(s.outIndex);
        if (q) return q;
      }
    }
    return frameQa.get(current.afterIndex) ?? null;
  }, [current, taskMode, dropStyle, currentCell, frameQa]);

  const busy = phase === "reading" || phase === "repairing" || phase === "exporting";
  const liveStatus = busy && elapsed ? `${status} · ${elapsed}s` : status;
  const hasOutput = repaired.size > 0 || replaced.size > 0 || removed.size > 0;
  const currentSettingsSig = `${quality}|${nativeRes ? 1 : 0}|${ensemble ? 1 : 0}|${colorMatch ? 1 : 0}|${blendStrength}|${backendPref}|${dropStyle}|${autoGate ? 1 : 0}`;
  const currentMarksSig = useMemo(
    () =>
      `${taskMode}|${markers
        .map((m) => `${m.afterIndex}:${m.kind ?? "d"}:${m.midCountOverride ?? ""}`)
        .join(",")}`,
    [taskMode, markers],
  );
  const outputSettingsDiffer = useMemo(() => {
    if (!hasOutput) return false;
    if (outputQuality !== quality) return true;
    if (outputMarksSig && outputMarksSig !== currentMarksSig) return true;
    for (const q of frameQa.values()) {
      if (q.settingsSig && q.settingsSig !== currentSettingsSig) return true;
    }
    return false;
  }, [hasOutput, outputQuality, quality, outputMarksSig, currentMarksSig, frameQa, currentSettingsSig]);

  const handleClearRepair = useCallback(() => {
    clearOutputs();
    setSourceA("original");
    setSourceB(takes.length ? takes[takes.length - 1]!.id : "original");
    setStageView("single");
    setSingleSide("a");
    setStatus("Cleared repair — back to original video (marks & Takes preserved).");
    pushToast("Cleared repair — back to original video", "info");
  }, [clearOutputs, takes, pushToast]);
  const repairedCount =
    [...repaired.values()].reduce((n, f) => n + f.length, 0) + replaced.size + removed.size;
  const outFrames =
    (meta?.frameCount ?? 0) +
    [...repaired.values()].reduce((n, f) => n + f.length, 0) -
    removed.size;
  const durationLocked =
    taskMode === "cadence" ||
    (taskMode === "freezes" && freezeMode === "fill") ||
    (taskMode === "drops" && dropStyle === "seam" && repairMode === "midframe") ||
    (taskMode === "both" && freezeMode === "fill" && dropStyle === "seam" && repairMode === "midframe");

  const repairedIndexSet = useMemo(() => {
    const s = new Set<number>();
    for (const k of repaired.keys()) s.add(k);
    for (const k of replaced.keys()) s.add(k);
    for (const k of removed) s.add(k);
    return s;
  }, [repaired, replaced, removed]);

  const repairedFramesSorted = useMemo(
    () => [...repairedIndexSet].sort((a, b) => a - b),
    [repairedIndexSet],
  );

  // Estimate RAM consumed by current outputs + saved Takes
  const ramEstimateMb = useMemo(() => {
    let bytes = 0;
    for (const arr of repaired.values()) for (const f of arr) bytes += f.data.byteLength;
    for (const f of replaced.values()) bytes += f.data.byteLength;
    for (const t of takes) {
      for (const arr of t.repaired.values()) for (const f of arr) bytes += f.data.byteLength;
      for (const f of t.replaced.values()) bytes += f.data.byteLength;
    }
    return Math.round(bytes / 1e6);
  }, [repaired, replaced, takes]);

  // Tab title live progress & completion indicator
  useEffect(() => {
    if (phase === "repairing" || phase === "exporting") {
      document.title = `[${Math.round(progress * 100)}%] Dropstitch`;
    } else if (hasOutput && meta) {
      document.title = `✓ ${meta.name} · Dropstitch`;
    } else {
      document.title = "Dropstitch — Local AI Video Repair & A/B Wipe Reviewer";
    }
  }, [phase, progress, hasOutput, meta]);

  // Screen Wake Lock while busy
  useEffect(() => {
    if ((phase === "repairing" || phase === "exporting") && wakeLockEnabled) {
      void acquireWakeLock();
    } else {
      void releaseWakeLock();
    }
  }, [phase, wakeLockEnabled]);

  // Unsaved / unexported browser tab close guard
  useEffect(() => {
    if (!hasOutput || exportedClean) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [hasOutput, exportedClean]);

  const stageSourceOptions = useMemo<StageSourceOption[]>(() => {
    const opts: StageSourceOption[] = [{ id: "original", label: "Original" }];
    if (hasOutput) {
      opts.push({
        id: "current",
        label: `Current · ${qualityDisplayName(outputQuality)}`,
      });
    }
    for (const t of takes) {
      opts.push({ id: t.id, label: t.label });
    }
    return opts;
  }, [hasOutput, outputQuality, takes]);

  useEffect(() => {
    const ids = new Set(stageSourceOptions.map((o) => o.id));
    if (!ids.has(sourceA)) setSourceA("original");
    if (!ids.has(sourceB)) {
      if (ids.has("current")) setSourceB("current");
      else if (takes.length) setSourceB(takes[takes.length - 1]!.id);
      else setSourceB("original");
    }
  }, [stageSourceOptions, sourceA, sourceB, takes]);

  const saveCurrentTake = useCallback(
    (autoPrefix?: string) => {
      if (!hasOutput) return;
      const idx = takes.length + 1;
      const id = `take-${Date.now()}`;
      const prefix = autoPrefix ?? `Take ${idx}`;
      const label = `${prefix} · ${qualityDisplayName(outputQuality)}`;
      const nextTake: RepairTake = {
        id,
        label,
        quality: outputQuality,
        taskMode,
        createdAt: Date.now(),
        repaired: new Map(repaired),
        replaced: new Map(replaced),
        removed: new Set(removed),
        frameQa: new Map(frameQa),
        avgSharpRatio: postRepairQa?.avgSharpRatio ?? null,
        frameCount: repairedCount,
      };
      setTakes((prev) => [...prev.slice(-(MAX_SAVED_TAKES - 1)), nextTake]);
      if (!autoPrefix) {
        pushToast(`Saved “${label}”`, "ok");
      }
      return id;
    },
    [
      hasOutput,
      takes.length,
      outputQuality,
      taskMode,
      repaired,
      replaced,
      removed,
      frameQa,
      postRepairQa?.avgSharpRatio,
      repairedCount,
      pushToast,
    ],
  );

  const compareTakeInMonitor = (takeId: string) => {
    setSourceA(takeId);
    setSourceB(hasOutput ? "current" : "original");
    setStageView("wipe");
  };

  const promoteTakeToCurrent = (takeId: string) => {
    const t = takes.find((x) => x.id === takeId);
    if (!t) return;
    setRepaired(new Map(t.repaired));
    setReplaced(new Map(t.replaced));
    setRemoved(new Set(t.removed));
    setFrameQa(new Map(t.frameQa));
    setOutputQuality(t.quality);
    setSourceB("current");
    setSingleSide("b");
    setExportedClean(false);
    pushToast(`Promoted “${t.label}” to active output`, "ok");
  };

  const renameTake = (takeId: string, label: string) => {
    setTakes((prev) => prev.map((t) => (t.id === takeId ? { ...t, label } : t)));
  };

  const deleteTake = (takeId: string) => {
    setTakes((prev) => prev.filter((t) => t.id !== takeId));
  };

  const purgeTakes = () => {
    setTakes([]);
    pushToast("Purged saved takes from RAM");
  };

  const resolveFrameForSource = useCallback(
    (
      sourceId: string,
      index: number,
      origFrame: ImageData,
      includeInserted = false,
    ): ImageData => {
      if (sourceId === "original") return origFrame;
      if (sourceId === "current") {
        return (
          replacedRef.current.get(index) ??
          (includeInserted ? repairedRef.current.get(index)?.[0] : undefined) ??
          origFrame
        );
      }
      const take = takesRef.current.find((t) => t.id === sourceId);
      if (take) {
        return (
          take.replaced.get(index) ??
          (includeInserted ? take.repaired.get(index)?.[0] : undefined) ??
          origFrame
        );
      }
      return origFrame;
    },
    [],
  );

  const currentFrameOrigin = useMemo<FrameOriginTag>(() => {
    const idx = playhead ?? current?.afterIndex ?? 0;
    if (removed.has(idx)) return "REMOVED";
    if (replaced.has(idx)) {
      if (taskMode === "cadence") {
        const slot = cadenceCells.flatMap((c) => c.slots).find((s) => s.outIndex === idx);
        if (slot && slot.a === slot.b) return "COPIED";
      }
      return "SYNTHESIZED";
    }
    if (repaired.has(idx)) return "INSERTED";
    return "ORIGINAL";
  }, [playhead, current?.afterIndex, removed, replaced, repaired, taskMode, cadenceCells]);

  const applyQualityPreset = (preset: QualityPresetId) => {
    if (preset === "draft") {
      setQuality("rife");
      setNativeRes(false);
      setEnsemble(false);
      pushToast("Preset: Draft 480p (RIFE Lite)");
    } else if (preset === "balanced") {
      setQuality("rife426");
      setNativeRes(true);
      setEnsemble(false);
      pushToast("Preset: Balanced Native (RIFE 4.26)");
    } else {
      setQuality("rife426");
      setNativeRes(true);
      setEnsemble(true);
      pushToast("Preset: Master Ensemble (RIFE 4.26)");
    }
  };

  const autoPreset: AutoQualityPreset =
    quality === "rife" && !nativeRes && !ensemble
      ? "fast"
      : quality === "amt" && nativeRes && ensemble
        ? "organic"
        : quality === "rife426" && nativeRes && !ensemble
          ? "best"
          : "custom";

  const customAutoQualityLabel = `${qualityDisplayName(quality)}${!nativeRes ? " · 480p" : ""}${
    rifeKind(quality) && ensemble ? " · Ensemble" : ""
  }`;

  const applyAutoPreset = (preset: Exclude<AutoQualityPreset, "custom">) => {
    if (preset === "fast") {
      setQuality("rife");
      setNativeRes(false);
      setEnsemble(false);
    } else if (preset === "organic") {
      setQuality("amt");
      setNativeRes(true);
      setEnsemble(true);
    } else {
      setQuality("rife426");
      setNativeRes(true);
      setEnsemble(false);
    }
  };

  const buildReportJson = () =>
    JSON.stringify(
      {
        app: "Dropstitch",
        createdAt: new Date().toISOString(),
        clip: meta,
        diagnosis,
        settings: {
          taskMode,
          freezeMode,
          repairMode,
          quality: outputQuality,
          backendPref,
          nativeRes,
          ensemble,
          midCount,
          dropStyle,
          autoGate,
          exportCodec,
          deband,
          colorMatch,
          blendStrength,
          threshold,
          cadence,
          scanPreset,
          skipSceneCuts,
        },
        qa: postRepairQa
          ? {
              verdict: postRepairQa.verdict ?? null,
              beforeCv: Number(postRepairQa.beforeCv.toFixed(4)),
              afterCv: Number(postRepairQa.afterCv.toFixed(4)),
              beforePeak: Number(postRepairQa.beforePeak.toFixed(3)),
              afterPeak: Number(postRepairQa.afterPeak.toFixed(3)),
              p90Before: postRepairQa.p90Before ?? null,
              p90After: postRepairQa.p90After ?? null,
              thirdHitchBefore: postRepairQa.thirdHitchBefore ?? null,
              thirdHitchAfter: postRepairQa.thirdHitchAfter ?? null,
              avgSharpRatio:
                postRepairQa.avgSharpRatio != null
                  ? Number(postRepairQa.avgSharpRatio.toFixed(3))
                  : null,
              avgSsim:
                postRepairQa.avgSsim != null ? Number(postRepairQa.avgSsim.toFixed(4)) : null,
              softWarnings: postRepairQa.softCount,
              gatedCount: postRepairQa.gatedCount ?? 0,
              ghostCount: postRepairQa.ghostCount ?? 0,
            }
          : null,
        sceneCuts: sceneCuts.map((c) => c.afterIndex),
        insertedAfter: [...repaired.entries()].map(([afterIndex, f]) => ({
          afterIndex,
          count: f.length,
        })),
        replacedFrames: [...replaced.keys()].sort((a, b) => a - b),
        removedFrames: [...removed].sort((a, b) => a - b),
      },
      null,
      2,
    );

  const downloadTextFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    saveBlobFile(url, filename);
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const downloadReport = () => {
    if (!meta) return;
    const stem = exportFilenameStem || meta.name.replace(/\.[^.]+$/, "");
    downloadTextFile(buildReportJson(), `${stem}-report.json`, "application/json");
    pushToast("Saved QA report JSON", "ok");
  };

  const exportNleMarkers = (fmt: "resolve-csv" | "edl" | "xml") => {
    if (!meta) return;
    const stem = exportFilenameStem || meta.name.replace(/\.[^.]+$/, "");
    const rate = conformFps ?? meta.fps;
    if (fmt === "resolve-csv") {
      downloadTextFile(
        buildDaVinciResolveCsv(meta, markers, sceneCuts, rate),
        `${stem}-resolve-markers.csv`,
        "text/csv",
      );
      pushToast("Exported DaVinci Resolve markers (.csv)", "ok");
    } else if (fmt === "edl") {
      downloadTextFile(
        buildCmx3600Edl(meta, markers, sceneCuts, rate),
        `${stem}-markers.edl`,
        "text/plain",
      );
      pushToast("Exported CMX 3600 EDL (.edl)", "ok");
    } else {
      downloadTextFile(
        buildFcpXmlMarkers(meta, markers, sceneCuts, rate),
        `${stem}-markers.xml`,
        "application/xml",
      );
      pushToast("Exported FCP / Premiere XML (.xml)", "ok");
    }
  };

  const copyQaMarkdown = () => {
    if (!meta) return;
    const md = buildQaMarkdown({
      meta,
      taskMode,
      quality: outputQuality,
      markerCount: markers.length,
      repairedCount,
      sceneCutCount: sceneCuts.length,
      qa: postRepairQa,
    });
    void navigator.clipboard?.writeText(md).then(
      () => pushToast("Copied QA Markdown table to clipboard", "ok"),
      () => pushToast("Clipboard access blocked by browser", "warn"),
    );
  };

  const copyCurrentTimecode = () => {
    const idx = playhead ?? current?.afterIndex ?? 0;
    const txt = `f${idx} (${smpteTimecode(idx, fps)} @ ${fps} fps)`;
    void navigator.clipboard?.writeText(txt).then(
      () => pushToast(`Copied ${txt}`, "ok"),
      () => pushToast("Clipboard unavailable", "warn"),
    );
  };

  const saveProjectFile = () => {
    if (!meta) return;
    const json = serializeProject(
      meta,
      {
        taskMode,
        freezeMode,
        repairMode,
        quality,
        backendPref,
        threshold,
        cadence,
        customPeriod,
        scanPreset,
        skipSceneCuts,
        nativeRes,
        ensemble,
        midCount,
        blackCount,
        dropStyle,
        autoGate,
        colorMatch,
        blendStrength,
        exportQuality,
        fullRes,
        muteAudio,
      },
      markers,
      scrub,
      cellNudges,
    );
    const stem = meta.name.replace(/\.[^.]+$/, "");
    downloadTextFile(json, `${stem}.dropstitch.json`, "application/json");
    pushToast(`Saved ${stem}.dropstitch.json`, "ok");
  };

  const loadProjectFile = (file: File) => {
    void file
      .text()
      .then((text) => {
        const proj = parseProject(text);
        setTaskMode(proj.settings.taskMode);
        setFreezeMode(proj.settings.freezeMode);
        setRepairMode(proj.settings.repairMode);
        setQuality(proj.settings.quality);
        setBackendPref(proj.settings.backendPref);
        setThreshold(proj.settings.threshold);
        setCadence(proj.settings.cadence);
        setCustomPeriod(proj.settings.customPeriod);
        setScanPreset(proj.settings.scanPreset);
        setSkipSceneCuts(proj.settings.skipSceneCuts);
        setNativeRes(proj.settings.nativeRes);
        setEnsemble(proj.settings.ensemble);
        setMidCount(proj.settings.midCount);
        setBlackCount(proj.settings.blackCount);
        setDropStyle(proj.settings.dropStyle ?? "insert");
        setAutoGate(proj.settings.autoGate ?? true);
        setColorMatch(proj.settings.colorMatch);
        setBlendStrength(proj.settings.blendStrength);
        setExportQuality(proj.settings.exportQuality);
        setFullRes(proj.settings.fullRes);
        setMuteAudio(proj.settings.muteAudio);
        clearOutputs();
        commitMarkers(proj.markers, 0);
        setScrub(proj.scrub);
        const nudges = new Map<number, CellNudge>();
        for (const [k, v] of Object.entries(proj.cellNudges)) {
          nudges.set(Number(k), v);
        }
        setCellNudges(nudges);
        pushToast(`Loaded project (${proj.markers.length} markers)`, "ok");
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Could not load project file.");
      });
  };

  const downloadLog = () => {
    const text = sessionLogText({
      phase,
      status,
      error,
      quality,
      backendPref,
      caps,
      lastBackend,
      repairMode,
      taskMode,
      freezeMode,
      skipSceneCuts,
      sceneCutCount: sceneCuts.length,
      nativeRes,
      ensemble,
      midCount,
      colorMatch,
      blendStrength,
      fullRes,
      muteAudio,
      bgWork,
      threshold,
      cadence,
      scanPreset,
      customPeriod,
      fps,
      workW,
      workH,
      markerCount: markers.length,
      repairedCuts: repaired.size,
      replacedFrames: replaced.size,
      removedFrames: removed.size,
      meta,
    });
    const name = `dropstitch-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    downloadTextFile(text, name, "application/json");
    pushToast("Downloaded session log", "ok");
  };

  const copyDiagnostics = () => {
    const text = sessionLogText({ error, phase, quality, backendPref, caps, meta });
    void navigator.clipboard?.writeText(text).then(
      () => pushToast("Copied diagnostics JSON to clipboard", "ok"),
      () => pushToast("Clipboard unavailable", "warn"),
    );
  };

  const pruneOutputsForMarkers = (nextMarkers: JumpMarker[]) => {
    const { repairedKeys, replacedKeys, removedKeys } = computeActiveOutputKeys({
      taskMode,
      dropStyle,
      freezeMode,
      midCount,
      markers: nextMarkers,
      scores,
      frameCount: meta?.frameCount ?? 0,
      cutSet,
      lumas,
      lumaWidth: analysisDims.w,
      cellNudges,
    });
    setRepaired((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const copy = new Map<number, ImageData[]>();
      for (const [k, v] of prev) {
        if (repairedKeys.has(k)) copy.set(k, v);
        else changed = true;
      }
      return changed ? copy : prev;
    });
    setReplaced((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const copy = new Map<number, ImageData>();
      for (const [k, v] of prev) {
        if (replacedKeys.has(k)) copy.set(k, v);
        else changed = true;
      }
      return changed ? copy : prev;
    });
    setRemoved((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const copy = new Set<number>();
      for (const k of prev) {
        if (removedKeys.has(k)) copy.add(k);
        else changed = true;
      }
      return changed ? copy : prev;
    });
    setFrameQa((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const copy = new Map<number, FrameQaInfo>();
      for (const [k, v] of prev) {
        if (repairedKeys.has(k) || replacedKeys.has(k)) copy.set(k, v);
        else changed = true;
      }
      return changed ? copy : prev;
    });
    if (!repairedKeys.size && !replacedKeys.size && !removedKeys.size) {
      setPreviewMid(null);
      setExportedClean(true);
    }
  };

  const pickFrame = (afterIndex: number) => {
    const i = markers.findIndex((m) => m.afterIndex === afterIndex);
    if (i >= 0) {
      const next = markers.filter((_, j) => j !== i);
      commitMarkers(next, next.length ? Math.min(i, next.length - 1) : 0);
      pruneOutputsForMarkers(next);
    } else {
      const kind: JumpMarker["kind"] =
        taskMode === "freezes" ? "freeze" : taskMode === "cadence" ? "cadence" : "drop";
      const next = [
        ...markers,
        {
          afterIndex,
          score: scores[afterIndex] ?? 0,
          cadenceAligned: false,
          kind,
        },
      ].sort((a, b) => a.afterIndex - b.afterIndex);
      commitMarkers(next, next.findIndex((m) => m.afterIndex === afterIndex));
    }
  };

  const addMarkerHere = () => {
    const idx =
      playhead != null
        ? Math.min(playhead, (meta?.frameCount ?? 2) - 2)
        : current
          ? Math.min(current.afterIndex + 1, (meta?.frameCount ?? 2) - 2)
          : 0;
    if (markers.some((x) => x.afterIndex === idx)) {
      setSelected(markers.findIndex((x) => x.afterIndex === idx));
      return;
    }
    pickFrame(idx);
  };

  const removeSelected = () => {
    if (!markers.length) return;
    const next = markers.filter((_, i) => i !== selected);
    commitMarkers(next, Math.max(0, selected - 1));
    pruneOutputsForMarkers(next);
    setPreviewMid(null);
  };

  const toggleMarkerReview = (idx: number) => {
    const order: MarkerReviewStatus[] = ["unreviewed", "approved", "flagged"];
    setMarkers((prev) =>
      prev.map((m, i) => {
        if (i !== idx) return m;
        const cur = m.review ?? "unreviewed";
        const next = order[(order.indexOf(cur) + 1) % order.length]!;
        return { ...m, review: next };
      }),
    );
  };

  const setCurrentMidOverride = (n: number | undefined) => {
    if (!current) return;
    setMarkers((prev) =>
      prev.map((m, i) => (i === selected ? { ...m, midCountOverride: n } : m)),
    );
  };

  const nudgeCurrentCell = (dStart: number, dEnd: number) => {
    if (!current) return;
    const key = current.afterIndex;
    setCellNudges((prev) => {
      const next = new Map(prev);
      const cur = next.get(key) ?? { dStart: 0, dEnd: 0 };
      next.set(key, {
        dStart: Math.max(-4, Math.min(2, cur.dStart + dStart)),
        dEnd: Math.max(-2, Math.min(4, cur.dEnd + dEnd)),
      });
      return next;
    });
  };

  // Bulk marker operations
  const bulkKeepInRange = () => {
    if (!scrub) return;
    const a = Math.min(scrub.from, scrub.to);
    const b = Math.max(scrub.from, scrub.to);
    const next = markers.filter((m) => m.afterIndex >= a && m.afterIndex <= b);
    commitMarkers(next, 0);
    pruneOutputsForMarkers(next);
    pushToast(`Kept ${next.length} markers inside f${a}–f${b}`);
  };

  const bulkDropInRange = () => {
    if (!scrub) return;
    const a = Math.min(scrub.from, scrub.to);
    const b = Math.max(scrub.from, scrub.to);
    const next = markers.filter((m) => m.afterIndex < a || m.afterIndex > b);
    commitMarkers(next, 0);
    pruneOutputsForMarkers(next);
    pushToast(`Removed markers inside f${a}–f${b}`);
  };

  const bulkKeepCadence = () => {
    const next = markers.filter((m) => m.cadenceAligned);
    commitMarkers(next, 0);
    pruneOutputsForMarkers(next);
    pushToast(`Kept ${next.length} cadence-aligned markers`);
  };

  const bulkClearAll = () => {
    commitMarkers([], 0);
    clearOutputs();
    pushToast("Cleared all markers");
  };

  const jumpNextWarning = useCallback(
    (dir: 1 | -1 = 1) => {
      const warnFrames = [...frameQa.entries()]
        .filter(([, q]) => q.softWarning)
        .map(([idx]) => idx)
        .sort((a, b) => a - b);
      if (!warnFrames.length) {
        pushToast("No soft warnings detected.");
        return;
      }
      const curFrame = playhead ?? current?.afterIndex ?? (dir > 0 ? -1 : Number.MAX_SAFE_INTEGER);
      const target =
        dir > 0
          ? (warnFrames.find((f) => f > curFrame) ?? warnFrames[0]!)
          : ([...warnFrames].reverse().find((f) => f < curFrame) ??
            warnFrames[warnFrames.length - 1]!);
      setPlayhead(target);
      const mIdx = markers.findIndex((m) => m.afterIndex === target);
      if (mIdx >= 0) setSelected(mIdx);
    },
    [frameQa, playhead, current?.afterIndex, markers, pushToast],
  );

  const inferSetup = useCallback(() => {
    const kind = rifeKind(quality);
    const isNeural = Boolean(kind);
    const canaryStatus =
      kind && caps?.webgpu ? caps.webgpuCanary?.[canaryKeyFor(caps.adapterInfo, kind)] : undefined;
    const willUseGpu = Boolean(
      isNeural &&
        caps?.webgpu &&
        (backendPref === "webgpu" || (backendPref === "auto" && canaryStatus === "verified")),
    );
    const inferCap = nativeRes ? (isNeural ? (willUseGpu ? MAX_SOURCE_EDGE : 1920) : 960) : 480;
    const grabInfer = (idx: number) => (nativeRes ? getSourceOrig(idx, inferCap) : getOrig(idx));
    return { inferCap, grabInfer };
  }, [quality, caps?.webgpu, caps?.webgpuCanary, caps?.adapterInfo, backendPref, nativeRes, getSourceOrig, getOrig]);

  const cancelRepair = () => {
    cancelRef.current = true;
    stopInterpWorker();
    setModelLoad(null);
    setEtaText(null);
    setStatus("Cancelling… keeping finished frames.");
  };

  const finalizeFrame = (
    frame: ImageData,
    a: ImageData,
    b: ImageData,
    t: number,
    backend: ActiveBackend,
    ms: number,
    wasWarm: boolean,
  ) => {
    const blended = blendFrameStrength(frame, a, b, t, blendStrength);
    const sharpRatio = computeSharpnessRatio(blended, a, b);
    const gate = evaluatePostGate(blended, a, b, t, sharpRatio);
    const rolledBack = autoGate && !gate.accepted;
    const finalImg = rolledBack ? (t < 0.5 ? a : b) : blended;
    const ssim = computeSynthSsim(finalImg, a, b);
    setLastBackend({ backend, ms });
    // Refresh cached WebGPU canary status once after first neural inference on Auto
    const kind = rifeKind(quality);
    if (
      kind &&
      caps?.webgpu &&
      !caps.webgpuCanary?.[canaryKeyFor(caps.adapterInfo, kind)]
    ) {
      void probeComputeCapabilities().then(setCaps);
    }
    if (wasWarm) {
      setBenchmarks(recordModelBenchmark(quality, ms, backend, Math.max(a.width, a.height)));
    }
    const qa: FrameQaInfo = {
      sharpRatio,
      ssim,
      softWarning: sharpRatio < 0.78 || gate.ghostWarning,
      gated: rolledBack,
      ghostWarning: gate.ghostWarning,
      postResidualRatio: gate.residualRatio,
      backend,
      quality,
      ms,
      settingsSig: currentSettingsSig,
    };
    return { frame: finalImg, qa };
  };

  const testSelectedMark = async () => {
    if (!current || !meta || phase === "repairing") return;
    const startingFreshModel = hasOutput && outputQuality !== quality;
    if (startingFreshModel) {
      const savedId = saveCurrentTake(`Prev`);
      if (savedId) setSourceA(savedId);
      setRepaired(new Map());
      setReplaced(new Map());
      setRemoved(new Set());
      setFrameQa(new Map());
    }
    setOutputQuality(quality);
    cancelRef.current = false;
    setPhase("repairing");
    setError(null);
    setProgress(0.15);
    const { inferCap, grabInfer } = inferSetup();
    const onModelProg = (p: ModelLoadProgress) => setModelLoad(p);

    try {
      if ((taskMode === "cadence" || (dropStyle === "seam" && current.kind !== "freeze")) && currentCell) {
        setStatus(
          `${taskMode === "cadence" ? "Testing cadence" : "Testing seam"} cell f${currentCell.start}→f${currentCell.end}…`,
        );
        const nextRep = startingFreshModel ? new Map<number, ImageData>() : new Map(replaced);
        const nextQa = startingFreshModel ? new Map<number, FrameQaInfo>() : new Map(frameQa);
        const cache = new Map<number, ImageData>();
        const getF = async (idx: number) => {
          const hit = cache.get(idx);
          if (hit) return hit;
          const img = await grabInfer(idx);
          cache.set(idx, img);
          return img;
        };
        for (let si = 0; si < currentCell.slots.length; si++) {
          const slot = currentCell.slots[si]!;
          if (slot.a === slot.b) {
            nextRep.set(slot.outIndex, await getF(slot.a));
          } else {
            const a = await getF(slot.a);
            const b = await getF(slot.b);
            const res = await repairMarkerDetailed(
              a,
              b,
              quality,
              colorMatch,
              inferCap,
              slot.t,
              ensemble,
              backendPref,
              onModelProg,
            );
            setModelLoad(null);
            const { frame, qa } = finalizeFrame(
              res.frame,
              a,
              b,
              slot.t,
              res.backend,
              res.ms,
              res.wasWarm,
            );
            nextRep.set(slot.outIndex, frame);
            nextQa.set(slot.outIndex, qa);
          }
          setProgress((si + 1) / currentCell.slots.length);
        }
        setReplaced(nextRep);
        setFrameQa(nextQa);
        setSourceB("current");
        setSingleSide("b");
        setExportedClean(false);
        setStatus(`Tested cell f${currentCell.start}→f${currentCell.end}. Press W for Wipe.`);
      } else if ((current.kind === "freeze" || taskMode === "freezes") && currentRun) {
        setStatus(`Testing freeze hold f${currentRun.keep}→f${currentRun.next}…`);
        const a = await grabInfer(currentRun.keep);
        const b = await grabInfer(currentRun.next);
        const nextRep = startingFreshModel ? new Map<number, ImageData>() : new Map(replaced);
        const nextQa = startingFreshModel ? new Map<number, FrameQaInfo>() : new Map(frameQa);
        const n = currentRun.extras.length;
        const plan = planFreezeFillOrder(n);
        const holdFrames = new Map<number, ImageData>([
          [-1, a],
          [n, b],
        ]);
        for (let si = 0; si < plan.length; si++) {
          const step = plan[si]!;
          const leftImg = holdFrames.get(step.left) ?? a;
          const rightImg = holdFrames.get(step.right) ?? b;
          const res = await repairMarkerDetailed(
            leftImg,
            rightImg,
            quality,
            colorMatch,
            inferCap,
            step.t,
            ensemble,
            backendPref,
            onModelProg,
          );
          setModelLoad(null);
          const { frame, qa } = finalizeFrame(
            res.frame,
            leftImg,
            rightImg,
            step.t,
            res.backend,
            res.ms,
            res.wasWarm,
          );
          holdFrames.set(step.index, frame);
          nextRep.set(currentRun.extras[step.index]!, frame);
          nextQa.set(currentRun.extras[step.index]!, qa);
          setProgress((si + 1) / plan.length);
        }
        setReplaced(nextRep);
        setFrameQa(nextQa);
        setSourceB("current");
        setSingleSide("b");
        setExportedClean(false);
        setStatus(`Tested hold f${currentRun.keep}→f${currentRun.next}.`);
      } else {
        setStatus(`Testing skip after f${current.afterIndex}…`);
        const a = await grabInfer(current.afterIndex);
        const b = await grabInfer(Math.min(current.afterIndex + 1, meta.frameCount - 1));
        const nMid = Math.max(1, Math.min(4, current.midCountOverride ?? midCount));
        const frames: ImageData[] = [];
        let lastQa: FrameQaInfo | null = null;
        for (let k = 1; k <= nMid; k++) {
          const t = k / (nMid + 1);
          const res = await repairMarkerDetailed(
            a,
            b,
            quality,
            colorMatch,
            inferCap,
            t,
            ensemble,
            backendPref,
            onModelProg,
          );
          setModelLoad(null);
          const { frame, qa } = finalizeFrame(res.frame, a, b, t, res.backend, res.ms, res.wasWarm);
          frames.push(frame);
          lastQa = qa;
          setProgress(k / nMid);
        }
        const nextRep = startingFreshModel ? new Map<number, ImageData[]>() : new Map(repaired);
        nextRep.set(current.afterIndex, frames);
        setRepaired(nextRep);
        if (lastQa) {
          const nextQa = startingFreshModel ? new Map<number, FrameQaInfo>() : new Map(frameQa);
          nextQa.set(current.afterIndex, lastQa);
          setFrameQa(nextQa);
        }
        setSourceB("current");
        setSingleSide("b");
        setExportedClean(false);
        setStatus(`Tested skip after f${current.afterIndex}.`);
      }
      if (chimeOnDone) playCompletionChime();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Single-mark test failed.");
    } finally {
      setModelLoad(null);
      setPhase("ready");
    }
  };

  const repairAll = async (opts?: {
    scope?: "auto" | "freezes" | "drops" | "both" | "cadence";
    onlySelection?: boolean;
    onlyFailed?: boolean;
  }) => {
    const work = opts?.scope && opts.scope !== "auto" ? opts.scope : taskMode;
    const selMin = opts?.onlySelection && scrub ? Math.min(scrub.from, scrub.to) : -Infinity;
    const selMax = opts?.onlySelection && scrub ? Math.max(scrub.from, scrub.to) : Infinity;

    const filterMark = (idx: number) => {
      if (idx < selMin || idx > selMax) return false;
      if (opts?.onlyFailed && !failedMarks.has(idx)) return false;
      return true;
    };

    const freezeMarks = markers.filter((m) => m.kind === "freeze" && filterMark(m.afterIndex));
    const dropMarks = markers.filter((m) => m.kind !== "freeze" && filterMark(m.afterIndex));
    const targetCells = cadenceCells.filter(
      (c) => c.end >= selMin && c.start <= selMax && (!opts?.onlyFailed || c.spikes.some((s) => failedMarks.has(s))),
    );

    const activeLen =
      work === "freezes"
        ? freezeMarks.length
        : work === "drops"
          ? dropMarks.length
          : work === "cadence"
            ? targetCells.length
            : freezeMarks.length + dropMarks.length;

    if (!activeLen || phase === "repairing") return;
    const switchingRun = hasOutput && outputSettingsDiffer && !opts?.onlyFailed && !opts?.onlySelection;
    if (switchingRun) {
      const savedId = saveCurrentTake(`Prev`);
      if (savedId) setSourceA(savedId);
    }
    setOutputQuality(quality);
    setOutputMarksSig(currentMarksSig);
    cancelRef.current = false;
    if (pipOn) await openProgressPip();

    const { inferCap, grabInfer } = inferSetup();
    const steadyMs: number[] = [];
    const onModelProg = (p: ModelLoadProgress) => setModelLoad(p);
    // Keep frames only if they match the exact active model + settings signature (or partial range/retry)
    const keepExisting =
      !switchingRun && (skipAlreadyRepaired || opts?.onlySelection || opts?.onlyFailed);
    const frameMatchesCurrent = (qaMap: Map<number, FrameQaInfo>, idx: number) =>
      qaMap.get(idx)?.settingsSig === currentSettingsSig;

    setPhase("repairing");
    setError(null);
    setProgress(0);
    setEtaText(null);
    const nextFailed = new Set<number>(opts?.onlyFailed ? [] : failedMarks);

    if (work === "cadence") {
      const nextRep = keepExisting ? new Map(replaced) : new Map<number, ImageData>();
      const nextQa = keepExisting ? new Map(frameQa) : new Map<number, FrameQaInfo>();
      const totalSlots = targetCells.reduce((n, c) => n + c.slots.length, 0) || 1;
      let done = 0;
      let failed = 0;
      let synthesized = 0;
      try {
        for (let ci = 0; ci < targetCells.length; ci++) {
          if (cancelRef.current) break;
          const cell = targetCells[ci]!;
          setStatus(
            `Smoothing cell ${ci + 1} / ${targetCells.length} (f${cell.start}→f${cell.end})`,
          );
          const cellFrameCache = new Map<number, ImageData>();
          const getCellFrame = async (idx: number) => {
            const hit = cellFrameCache.get(idx);
            if (hit) return hit;
            const img = await grabInfer(idx);
            cellFrameCache.set(idx, img);
            return img;
          };

          for (const slot of cell.slots) {
            if (cancelRef.current) break;
            if (
              keepExisting &&
              nextRep.has(slot.outIndex) &&
              (slot.a === slot.b || frameMatchesCurrent(nextQa, slot.outIndex))
            ) {
              done++;
              setProgress(done / totalSlots);
              continue;
            }
            await yieldToUi();
            try {
              if (slot.a === slot.b) {
                nextRep.set(slot.outIndex, await getCellFrame(slot.a));
              } else {
                const a = await getCellFrame(slot.a);
                const b = await getCellFrame(slot.b);
                const res = await repairMarkerDetailed(
                  a,
                  b,
                  quality,
                  colorMatch,
                  inferCap,
                  slot.t,
                  ensemble,
                  backendPref,
                  onModelProg,
                );
                setModelLoad(null);
                const { frame, qa } = finalizeFrame(
                  res.frame,
                  a,
                  b,
                  slot.t,
                  res.backend,
                  res.ms,
                  res.wasWarm,
                );
                nextRep.set(slot.outIndex, frame);
                nextQa.set(slot.outIndex, qa);
                if (res.wasWarm) steadyMs.push(res.ms);
                synthesized++;
              }
              cell.spikes.forEach((s) => nextFailed.delete(s));
            } catch (e) {
              if (cancelRef.current) break;
              failed++;
              cell.spikes.forEach((s) => nextFailed.add(s));
              setError(
                e instanceof Error
                  ? `Cell ${ci + 1} failed (${e.message}). Kept ${nextRep.size} smoothed frames.`
                  : `Cell ${ci + 1} failed.`,
              );
            }
            done++;
            setProgress(done / totalSlots);
            setEtaText(computeSteadyEta(steadyMs, totalSlots - done));
          }
          setReplaced(new Map(nextRep));
          setFrameQa(new Map(nextQa));
          await betweenMarks();
        }
        setFailedMarks(nextFailed);
        setRepaired(new Map());
        setRemoved(new Set());
        setSourceB("current");
        setSingleSide("b");
        if (uiModeRef.current === "auto") setStageView("wipe");
        setExportedClean(false);
        setStatus(
          cancelRef.current
            ? `Cancelled — kept ${nextRep.size} smoothed frames.`
            : `Smoothed ${nextRep.size} frames (${synthesized} new) across ${targetCells.length} cells${
                failed ? ` · ${failed} failed` : ""
              }.`,
        );
        if (!cancelRef.current && chimeOnDone) playCompletionChime();
      } catch (e) {
        if (nextRep.size) setReplaced(new Map(nextRep));
        setError(e instanceof Error ? e.message : "Cadence smooth failed.");
      } finally {
        setModelLoad(null);
        setEtaText(null);
        setPhase("ready");
      }
      return;
    }

    let bothReplacedSeed: Map<number, ImageData> | null = null;
    let bothQaSeed: Map<number, FrameQaInfo> | null = null;

    if (work === "freezes" || work === "both") {
      const runs = extrasToRuns(
        freezeMarks.map((m) => m.afterIndex),
        meta?.frameCount ?? 0,
        cutSet,
        scores,
      );
      if (freezeMode === "remove") {
        setRemoved(new Set(runs.flatMap((r) => r.extras)));
        setReplaced(new Map());
        if (work === "freezes") setRepaired(new Map());
        const n = runs.reduce((s, r) => s + r.extras.length, 0);
        setStatus(`Removed ${n} duplicate frames across ${runs.length} holds.`);
        setExportedClean(false);
        if (work === "freezes") {
          setSourceB("current");
          setSingleSide("b");
          setPhase("ready");
          return;
        }
      } else if (runs.length) {
        const nextRep = keepExisting ? new Map(replaced) : new Map<number, ImageData>();
        const nextQa = keepExisting ? new Map(frameQa) : new Map<number, FrameQaInfo>();
        let failed = 0;
        let done = 0;
        const total = runs.reduce((s, r) => s + r.extras.length, 0) || 1;
        try {
          for (let ri = 0; ri < runs.length; ri++) {
            if (cancelRef.current) break;
            const run = runs[ri]!;
            setStatus(`Fill hold ${ri + 1} / ${runs.length} (f${run.keep}→f${run.next})`);
            try {
              const a = await grabInfer(run.keep);
              const b = await grabInfer(run.next);
              const n = run.extras.length;
              const plan = planFreezeFillOrder(n);
              const holdFrames = new Map<number, ImageData>([
                [-1, a],
                [n, b],
              ]);
              for (const step of plan) {
                if (cancelRef.current) break;
                const outIdx = run.extras[step.index]!;
                if (keepExisting && nextRep.has(outIdx) && frameMatchesCurrent(nextQa, outIdx)) {
                  holdFrames.set(step.index, nextRep.get(outIdx)!);
                  done++;
                  setProgress((done / total) * (work === "both" ? 0.5 : 1));
                  continue;
                }
                await yieldToUi();
                const leftImg = holdFrames.get(step.left) ?? a;
                const rightImg = holdFrames.get(step.right) ?? b;
                const res = await repairMarkerDetailed(
                  leftImg,
                  rightImg,
                  quality,
                  colorMatch,
                  inferCap,
                  step.t,
                  ensemble,
                  backendPref,
                  onModelProg,
                );
                setModelLoad(null);
                const { frame, qa } = finalizeFrame(
                  res.frame,
                  leftImg,
                  rightImg,
                  step.t,
                  res.backend,
                  res.ms,
                  res.wasWarm,
                );
                holdFrames.set(step.index, frame);
                nextRep.set(outIdx, frame);
                nextQa.set(outIdx, qa);
                nextFailed.delete(outIdx);
                if (res.wasWarm) steadyMs.push(res.ms);
                done++;
                setProgress((done / total) * (work === "both" ? 0.5 : 1));
                setEtaText(computeSteadyEta(steadyMs, total - done));
              }
            } catch (e) {
              if (cancelRef.current) break;
              failed++;
              run.extras.forEach((x) => nextFailed.add(x));
              setError(
                e instanceof Error
                  ? `Hold ${ri + 1} failed (${e.message}).`
                  : `Hold ${ri + 1} failed.`,
              );
            }
            setReplaced(new Map(nextRep));
            setFrameQa(new Map(nextQa));
            await betweenMarks();
          }
          setFailedMarks(nextFailed);
          bothReplacedSeed = nextRep;
          bothQaSeed = nextQa;
          if (work === "freezes") setRepaired(new Map());
          setRemoved(new Set());
          setSourceB("current");
          setSingleSide("b");
          if (uiModeRef.current === "auto") setStageView("wipe");
          setExportedClean(false);
          setStatus(
            cancelRef.current
              ? `Cancelled — kept ${nextRep.size} filled frames.`
              : `Filled ${nextRep.size} freeze frames across ${runs.length} holds${
                  failed ? ` · ${failed} failed` : ""
                }.`,
          );
          if (!cancelRef.current && work === "freezes" && chimeOnDone) playCompletionChime();
        } catch (e) {
          if (nextRep.size) setReplaced(new Map(nextRep));
          setError(e instanceof Error ? e.message : "Fill hold failed.");
          setModelLoad(null);
          setEtaText(null);
          setPhase("ready");
          return;
        }
        if (work === "freezes" || cancelRef.current) {
          setModelLoad(null);
          setEtaText(null);
          setPhase("ready");
          return;
        }
      } else if (work === "freezes") {
        setStatus("No freeze marks in scope.");
        setPhase("ready");
        return;
      }
    }

    if (!dropMarks.length) {
      setModelLoad(null);
      setEtaText(null);
      setPhase("ready");
      return;
    }

    // Duration-locked SEAM drop spread mode (redistributes drop across ±3..5f without shifting audio/length)
    if (repairMode === "midframe" && dropStyle === "seam") {
      const seamMidCounts = new Map<number, number>();
      for (const m of dropMarks) {
        seamMidCounts.set(m.afterIndex, Math.max(1, Math.min(4, m.midCountOverride ?? midCount)));
      }
      const targetSeamCells = buildSeamCellsForDrops(
        scores,
        dropMarks.map((m) => m.afterIndex),
        meta?.frameCount ?? 0,
        cutSet,
        lumas,
        analysisDims.w,
        4,
        seamMidCounts,
      );
      if (!targetSeamCells.length) {
        setStatus("No valid seam spans around marked skips.");
        setPhase("ready");
        return;
      }
      const nextRep = bothReplacedSeed
        ? new Map(bothReplacedSeed)
        : keepExisting
          ? new Map(replaced)
          : new Map<number, ImageData>();
      const nextQa = bothQaSeed
        ? new Map(bothQaSeed)
        : keepExisting
          ? new Map(frameQa)
          : new Map<number, FrameQaInfo>();
      const totalSlots = targetSeamCells.reduce((n, c) => n + c.slots.length, 0) || 1;
      let done = 0;
      let failed = 0;
      let synthesized = 0;
      try {
        for (let ci = 0; ci < targetSeamCells.length; ci++) {
          if (cancelRef.current) break;
          const cell = targetSeamCells[ci]!;
          setStatus(
            `Seam-smoothing skip ${ci + 1} / ${targetSeamCells.length} (f${cell.start}→f${cell.end})`,
          );
          const cellFrameCache = new Map<number, ImageData>();
          const getCellFrame = async (idx: number) => {
            const hit = cellFrameCache.get(idx);
            if (hit) return hit;
            const img = await grabInfer(idx);
            cellFrameCache.set(idx, img);
            return img;
          };
          for (const slot of cell.slots) {
            if (cancelRef.current) break;
            if (
              keepExisting &&
              nextRep.has(slot.outIndex) &&
              (slot.a === slot.b || frameMatchesCurrent(nextQa, slot.outIndex))
            ) {
              done++;
              setProgress(
                (work === "both" ? 0.5 : 0) + (done / totalSlots) * (work === "both" ? 0.5 : 1),
              );
              continue;
            }
            await yieldToUi();
            try {
              if (slot.a === slot.b) {
                nextRep.set(slot.outIndex, await getCellFrame(slot.a));
              } else {
                const a = await getCellFrame(slot.a);
                const b = await getCellFrame(slot.b);
                const res = await repairMarkerDetailed(
                  a,
                  b,
                  quality,
                  colorMatch,
                  inferCap,
                  slot.t,
                  ensemble,
                  backendPref,
                  onModelProg,
                );
                setModelLoad(null);
                const { frame, qa } = finalizeFrame(
                  res.frame,
                  a,
                  b,
                  slot.t,
                  res.backend,
                  res.ms,
                  res.wasWarm,
                );
                nextRep.set(slot.outIndex, frame);
                nextQa.set(slot.outIndex, qa);
                if (res.wasWarm) steadyMs.push(res.ms);
                synthesized++;
              }
              cell.spikes.forEach((s) => nextFailed.delete(s));
            } catch (e) {
              if (cancelRef.current) break;
              failed++;
              cell.spikes.forEach((s) => nextFailed.add(s));
              setError(
                e instanceof Error
                  ? `Seam ${ci + 1} failed (${e.message}).`
                  : `Seam ${ci + 1} failed.`,
              );
            }
            done++;
            setProgress(
              (work === "both" ? 0.5 : 0) + (done / totalSlots) * (work === "both" ? 0.5 : 1),
            );
            setEtaText(computeSteadyEta(steadyMs, totalSlots - done));
          }
          setReplaced(new Map(nextRep));
          setFrameQa(new Map(nextQa));
          await betweenMarks();
        }
        setFailedMarks(nextFailed);
        setRepaired(new Map());
        setSourceB("current");
        setSingleSide("b");
        if (uiModeRef.current === "auto") setStageView("wipe");
        setExportedClean(false);
        setStatus(
          cancelRef.current
            ? `Cancelled — kept ${nextRep.size} seam-smoothed frames.`
            : `Seam-smoothed ${synthesized} frames across ${targetSeamCells.length} drop spans (duration & audio locked)${
                failed ? ` · ${failed} failed` : ""
              }.`,
        );
        if (!cancelRef.current && chimeOnDone) playCompletionChime();
      } catch (e) {
        if (nextRep.size) setReplaced(new Map(nextRep));
        setError(e instanceof Error ? e.message : "Seam smooth failed.");
      } finally {
        setModelLoad(null);
        setEtaText(null);
        setPhase("ready");
      }
      return;
    }

    const next = keepExisting ? new Map(repaired) : new Map<number, ImageData[]>();
    const nextQa = bothQaSeed ? new Map(bothQaSeed) : new Map(frameQa);
    const nBlack = Math.max(1, Math.min(48, blackCount));
    const totalSynth = dropMarks.reduce(
      (sum, m) => sum + Math.max(1, Math.min(4, m.midCountOverride ?? midCount)),
      0,
    );
    let doneSynth = 0;
    let failed = 0;

    try {
      for (let i = 0; i < dropMarks.length; i++) {
        if (cancelRef.current) break;
        const m = dropMarks[i]!;
        const nMid = Math.max(1, Math.min(4, m.midCountOverride ?? midCount));
        if (
          keepExisting &&
          next.get(m.afterIndex)?.length === nMid &&
          frameMatchesCurrent(nextQa, m.afterIndex)
        ) {
          doneSynth += nMid;
          setProgress(
            (work === "both" ? 0.5 : 0) +
              (doneSynth / Math.max(1, totalSynth)) * (work === "both" ? 0.5 : 1),
          );
          continue;
        }
        try {
          if (repairMode === "black") {
            setStatus(`Black insert ${i + 1} / ${dropMarks.length} (after f${m.afterIndex})`);
            const sample = await grabInfer(m.afterIndex);
            next.set(m.afterIndex, makeBlackFrames(sample.width, sample.height, nBlack));
            doneSynth += nMid;
            setProgress((i + 1) / dropMarks.length);
          } else {
            setStatus(`Interpolating skip ${i + 1} / ${dropMarks.length} (after f${m.afterIndex})`);
            const a = await grabInfer(m.afterIndex);
            const b = await grabInfer(Math.min(m.afterIndex + 1, (meta?.frameCount ?? 1) - 1));
            const frames: ImageData[] = [];
            let lastQa: FrameQaInfo | null = null;
            for (let k = 1; k <= nMid; k++) {
              if (cancelRef.current) break;
              await yieldToUi();
              const t = k / (nMid + 1);
              const res = await repairMarkerDetailed(
                a,
                b,
                quality,
                colorMatch,
                inferCap,
                t,
                ensemble,
                backendPref,
                onModelProg,
              );
              setModelLoad(null);
              const { frame, qa } = finalizeFrame(
                res.frame,
                a,
                b,
                t,
                res.backend,
                res.ms,
                res.wasWarm,
              );
              frames.push(frame);
              lastQa = qa;
              if (res.wasWarm) steadyMs.push(res.ms);
              doneSynth++;
              setProgress(
                (work === "both" ? 0.5 : 0) +
                  (doneSynth / Math.max(1, totalSynth)) * (work === "both" ? 0.5 : 1),
              );
              setEtaText(computeSteadyEta(steadyMs, totalSynth - doneSynth));
            }
            if (frames.length === nMid) {
              next.set(m.afterIndex, frames);
              if (lastQa) nextQa.set(m.afterIndex, lastQa);
              nextFailed.delete(m.afterIndex);
            }
          }
        } catch (e) {
          if (cancelRef.current) break;
          failed++;
          nextFailed.add(m.afterIndex);
          setError(
            e instanceof Error
              ? `Jump ${i + 1} failed (${e.message}). Kept ${next.size} finished inserts.`
              : `Jump ${i + 1} failed.`,
          );
        }
        setRepaired(new Map(next));
        setFrameQa(new Map(nextQa));
        await betweenMarks();
      }
      setFailedMarks(nextFailed);
      setSourceB("current");
      setSingleSide("b");
      if (uiModeRef.current === "auto") setStageView("wipe");
      setExportedClean(false);
      const added = [...next.values()].reduce((n, f) => n + f.length, 0);
      setStatus(
        cancelRef.current
          ? `Cancelled — kept ${added} inserted frames.`
          : `Inserted ${added} midframes${failed ? ` · ${failed} failed` : ""}.`,
      );
      if (!cancelRef.current && chimeOnDone) playCompletionChime();
    } catch (e) {
      if (next.size) setRepaired(new Map(next));
      setError(e instanceof Error ? e.message : "Repair failed.");
    } finally {
      setModelLoad(null);
      setEtaText(null);
      setPhase("ready");
    }
  };

  const buildStreamFeeder = async (range?: { from: number; to: number } | null): Promise<{
    feed: FrameFeeder;
    outCount: number;
    inserted: number;
    replacedN: number;
    removedN: number;
    outW: number;
    outH: number;
  }> => {
    if (!meta) throw new Error("No clip loaded.");
    const lo = range ? Math.max(0, Math.min(range.from, range.to)) : 0;
    const hi = range ? Math.min(meta.frameCount - 1, Math.max(range.from, range.to)) : meta.frameCount - 1;

    const { slots, inserted, replacedN, removedN } = buildTimelineSlots(
      meta.frameCount,
      repaired,
      new Set(replaced.keys()),
      removed,
    );
    const activeSlots = range
      ? slots.filter((s) => {
          const idx = s.kind === "ins" ? s.after : s.i;
          return idx >= lo && idx <= hi;
        })
      : slots;

    const session = sessionRef.current;
    const { w: outW, h: outH } = session
      ? fullRes
        ? fitSize(session.width, session.height, MAX_SOURCE_EDGE)
        : { w: session.workW, h: session.workH }
      : fitSize(meta.width, meta.height, fullRes ? MAX_SOURCE_EDGE : 1280);

    const feed: FrameFeeder = async (emit) => {
      if (session) {
        await streamSampleFrames(session, outW, outH, hi + 1, async (i, drawOrig) => {
          if (i < lo || i > hi) return;
          if (!removed.has(i)) {
            const rep = replaced.get(i);
            if (rep) {
              await emit((ctx, scratch) => drawImageScaled(rep, ctx, scratch, outW, outH));
            } else {
              await emit((ctx) => drawOrig(ctx));
            }
          }
          const extras = repaired.get(i);
          if (extras?.length) {
            for (const ins of extras) {
              await emit((ctx, scratch) => drawImageScaled(ins, ctx, scratch, outW, outH));
            }
          }
        });
        return;
      }

      const grab = fullRes ? (idx: number) => getSourceOrig(idx, MAX_SOURCE_EDGE) : getOrig;
      for (const slot of activeSlots) {
        let img: ImageData;
        if (slot.kind === "orig") img = await grab(slot.i);
        else if (slot.kind === "rep") img = replaced.get(slot.i) ?? (await grab(slot.i));
        else img = repaired.get(slot.after)?.[slot.k] ?? makeBlackFrames(outW, outH, 1)[0]!;
        await emit((ctx, scratch) => drawImageScaled(img, ctx, scratch, outW, outH));
      }
    };

    return { feed, outCount: activeSlots.length, inserted, replacedN, removedN, outW, outH };
  };

  const exportClip = async (opts?: { autoDownload?: boolean }) => {
    if (!meta) return;
    if (pipOn) await openProgressPip();
    setPhase("exporting");
    setError(null);
    setProgress(0);
    try {
      const activeRange = uiMode === "studio" && trimToSelection && scrub ? scrub : null;
      const exportFps = (uiMode === "studio" ? conformFps : null) ?? meta.fps;
      const { feed, outCount, inserted, outW, outH } = await buildStreamFeeder(activeRange);
      const audioPlan =
        muteAudio || removed.size > 0 || !sessionRef.current || activeRange || (uiMode === "studio" && conformFps)
          ? null
          : {
              input: sessionRef.current.input,
              inserts: [...repaired.entries()].map(([afterIndex, frames]) => ({
                afterIndex,
                count: frames.length,
              })),
              fps: meta.fps,
            };

      let lastUi = 0;
      const { blob, mime, hadAudio, codecUsed } = await encodeStreamedMp4(
        feed,
        outCount,
        outW,
        outH,
        exportFps,
        (d, t) => {
          const now = performance.now();
          if (d === t || now - lastUi > 250) {
            lastUi = now;
            setProgress(d / t);
            setStatus(`Encoding ${d} / ${t} · ${outW}×${outH} @ ${exportFps} fps`);
          }
        },
        audioPlan,
        exportQuality,
        {
          codec: exportCodec,
          deband,
          colorSpace: meta.colorSpace,
        },
      );
      const ext = mime.includes("mp4") ? "mp4" : "webm";
      const stem = exportFilenameStem.trim() || meta.name.replace(/\.[^.]+$/, "") + "-dropstitch";
      const name = `${stem}.${ext}`;
      const url = URL.createObjectURL(blob);
      if (download?.url) URL.revokeObjectURL(download.url);
      setDownload({ url, name, blob });
      setExportedClean(true);
      if (opts?.autoDownload) saveBlobFile(url, name);
      const audioLabel = !hadAudio
        ? " · no audio"
        : inserted === 0
          ? " · audio synced"
          : " · audio padded";
      setStatus(
        `Encoded ${outCount} frames (${codecUsed.toUpperCase()}${deband ? " + deband" : ""}) at ${outW}×${outH} @ ${exportFps} fps${audioLabel}.`,
      );
      pushToast(opts?.autoDownload ? `Saved ${name}` : `Encoded ${name} (${codecUsed.toUpperCase()})`, "ok");
      if (chimeOnDone) playCompletionChime();
      setInspectorTab("export");
      setPhase("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed.");
      setPhase("ready");
    }
  };

  /** Export Before/After moving Wipe or Side-by-Side MP4 for client/director review. */
  const exportClientReview = async (
    layout: ClientReviewLayout,
    opts?: { speed?: ReviewSpeed; autoDownload?: boolean },
  ) => {
    if (!meta) return;
    if (pipOn) await openProgressPip();
    setPhase("exporting");
    setError(null);
    setProgress(0);
    try {
      const effectiveSpeed = opts?.speed ?? reviewSpeed;
      const activeRange = uiMode === "studio" && trimToSelection && scrub ? scrub : null;
      const lo = activeRange ? Math.max(0, Math.min(activeRange.from, activeRange.to)) : 0;
      const hi = activeRange
        ? Math.min(meta.frameCount - 1, Math.max(activeRange.from, activeRange.to))
        : meta.frameCount - 1;
      const steps = buildClientReviewSteps(
        lo,
        hi,
        repaired,
        new Set(replaced.keys()),
        removed,
      );
      const count = Math.max(1, steps.length);
      const rep = Math.max(1, Math.round(1 / effectiveSpeed));
      const totalOut = count * rep;
      const exportFps = (uiMode === "studio" ? conformFps : null) ?? meta.fps;
      const { w: outW, h: outH } = fitSize(meta.width, meta.height, fullRes ? 1920 : 1280);
      const scratchA = document.createElement("canvas");
      const scratchB = document.createElement("canvas");

      let lastOrigIdx = -1;
      let lastOrigImg: ImageData | null = null;
      const getOrigCached = async (idx: number): Promise<ImageData> => {
        if (idx === lastOrigIdx && lastOrigImg) return lastOrigImg;
        const img = await getSourceOrig(idx, outW);
        lastOrigIdx = idx;
        lastOrigImg = img;
        return img;
      };

      const feed: FrameFeeder = async (emit) => {
        let outIdx = 0;
        for (const step of steps) {
          const orig = await getOrigCached(step.beforeIndex);
          let repImg: ImageData;
          if (step.after.kind === "rep") {
            repImg = replaced.get(step.after.index) ?? (await getOrigCached(step.after.index));
          } else if (step.after.kind === "ins") {
            repImg = repaired.get(step.after.afterIndex)?.[step.after.midIndex] ?? orig;
          } else {
            repImg =
              step.after.index === step.beforeIndex
                ? orig
                : await getOrigCached(step.after.index);
          }
          for (let r = 0; r < rep; r++) {
            const frac = outIdx / Math.max(1, totalOut - 1);
            outIdx++;
            await emit((ctx) =>
              drawClientReviewFrame(
                ctx,
                scratchA,
                scratchB,
                orig,
                repImg,
                layout,
                frac,
                outW,
                outH,
                step.labelFrame,
                exportFps,
                effectiveSpeed,
                true,
              ),
            );
          }
        }
      };

      let lastUi = 0;
      const { blob } = await encodeStreamedMp4(
        feed,
        totalOut,
        outW,
        outH,
        exportFps,
        (d, t) => {
          const now = performance.now();
          if (d === t || now - lastUi > 250) {
            lastUi = now;
            setProgress(d / t);
            setStatus(
              `Encoding ${layout.toUpperCase()}${effectiveSpeed < 1 ? ` ${effectiveSpeed}×` : ""} review ${d} / ${t}`,
            );
          }
        },
        null,
        exportQuality,
        { codec: exportCodec, deband: false, colorSpace: meta.colorSpace },
      );
      const stem = exportFilenameStem.trim() || meta.name.replace(/\.[^.]+$/, "");
      const speedSuffix = effectiveSpeed < 1 ? `-${effectiveSpeed}x` : "";
      const name = `${stem}-review-${layout}${speedSuffix}.mp4`;
      const url = URL.createObjectURL(blob);
      if (download?.url) URL.revokeObjectURL(download.url);
      setDownload({ url, name, blob });
      if (opts?.autoDownload) saveBlobFile(url, name);
      setStatus(
        `Encoded client review ${layout.toUpperCase()}${effectiveSpeed < 1 ? ` (${effectiveSpeed}× slow-mo)` : ""} MP4 (${totalOut}f).`,
      );
      pushToast(opts?.autoDownload ? `Saved ${name}` : `Encoded ${name}`, "ok");
      if (chimeOnDone) playCompletionChime();
      setInspectorTab("export");
      setPhase("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Client review export failed.");
      setPhase("ready");
    }
  };

  const exportSequence = async (format: SequenceFormat) => {
    if (!meta) return;
    setPhase("exporting");
    setError(null);
    setProgress(0);
    try {
      const activeRange = trimToSelection && scrub ? scrub : null;
      const { feed, outCount, inserted, replacedN, removedN, outW, outH } =
        await buildStreamFeeder(activeRange);
      let lastUi = 0;
      const blob = await encodeStreamedSequence(
        feed,
        outCount,
        outW,
        outH,
        format,
        {
          fps: conformFps ?? meta.fps,
          inserts: inserted,
          replaced: replacedN,
          removed: removedN,
          name: meta.name,
          reportJson: buildReportJson(),
        },
        (d, t) => {
          const now = performance.now();
          if (d === t || now - lastUi > 250) {
            lastUi = now;
            setProgress(d / t);
            setStatus(`Sequence ${d} / ${t} ${format.toUpperCase()} ${outW}×${outH}`);
          }
        },
      );
      const stem = exportFilenameStem.trim() || meta.name.replace(/\.[^.]+$/, "") + "-dropstitch";
      const name = `${stem}-frames.zip`;
      const url = URL.createObjectURL(blob);
      if (download?.url) URL.revokeObjectURL(download.url);
      setDownload({ url, name, blob });
      setExportedClean(true);
      setStatus(`ZIP ${outCount} frames + report.json.`);
      pushToast(`Encoded ${name}`, "ok");
      if (chimeOnDone) playCompletionChime();
      setInspectorTab("export");
      setPhase("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sequence export failed.");
      setPhase("ready");
    }
  };

  const stopPlay = () => {
    playingRef.current = false;
    setPlaying(false);
  };

  const seekFrame = useCallback(
    async (index: number) => {
      if (!meta) return;
      const i = Math.max(0, Math.min(meta.frameCount - 1, index));
      setPlayhead(i);
      try {
        const orig = await getOrig(i);
        const frameA = resolveFrameForSource(sourceARef.current, i, orig, true);
        const frameB = resolveFrameForSource(sourceBRef.current, i, orig, true);
        stageRef.current?.paintPair(frameA, frameB);
      } catch {
        /* ignore */
      }
    },
    [meta, getOrig, resolveFrameForSource],
  );

  const stepPlayhead = (delta: number) => {
    if (!meta) return;
    stopPlay();
    const base = playhead ?? current?.afterIndex ?? 0;
    void seekFrame(base + delta);
  };

  const setInPoint = () => {
    if (!meta) return;
    const f = playhead ?? current?.afterIndex ?? 0;
    setScrub((prev) => ({ from: f, to: prev ? Math.max(f, prev.to) : meta.frameCount - 1 }));
    pushToast(`In point set at f${f}`);
  };

  const setOutPoint = () => {
    if (!meta) return;
    const f = playhead ?? current?.afterIndex ?? 0;
    setScrub((prev) => ({ from: prev ? Math.min(prev.from, f) : 0, to: f }));
    pushToast(`Out point set at f${f}`);
  };

  const playWindow = async (start: number, end: number, loop: boolean, startFrom?: number) => {
    if (!meta || playingRef.current) return;
    const a = Math.max(0, Math.min(start, end));
    const b = Math.min(meta.frameCount - 1, Math.max(start, end));

    playingRef.current = true;
    setPlaying(true);

    const waitUntil = (deadline: number) =>
      new Promise<void>((resolve) => {
        const tick = (now: number) => {
          if (!playingRef.current || now >= deadline) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });

    const cacheFrame = (idx: number, img: ImageData) => {
      const cache = previewCacheRef.current;
      if (cache.has(idx)) {
        cache.delete(idx);
      } else if (cache.size >= MAX_RAM_PREVIEW_CACHE) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(idx, img);
    };

    const isRemovedInSource = (sourceId: string, idx: number): boolean => {
      if (sourceId === "original") return false;
      if (sourceId === "current") return removedRef.current.has(idx);
      const take = takesRef.current.find((t) => t.id === sourceId);
      return Boolean(take?.removed.has(idx));
    };

    const presentFrame = async (i: number, origFrame: ImageData, clock: { next: number }) => {
      if (stageViewRef.current === "single") {
        const activeSrc =
          singleSideRef.current === "b" ? sourceBRef.current : sourceARef.current;
        if (isRemovedInSource(activeSrc, i)) return;
      }
      setPlayhead(i);
      const nextKeptFor = (sourceId: string): ImageData => {
        if (!isRemovedInSource(sourceId, i)) return origFrame;
        for (let ni = i + 1; ni <= b; ni++) {
          if (!isRemovedInSource(sourceId, ni)) {
            return previewCacheRef.current.get(ni) ?? origFrame;
          }
        }
        return origFrame;
      };
      const frameA = resolveFrameForSource(sourceARef.current, i, nextKeptFor(sourceARef.current));
      const frameB = resolveFrameForSource(sourceBRef.current, i, nextKeptFor(sourceBRef.current));
      stageRef.current?.paintPair(frameA, frameB);

      const frameMs = 1000 / Math.max(1, fps * playSpeedRef.current);
      clock.next += frameMs;
      const now = performance.now();
      if (clock.next < now - frameMs * 2) {
        clock.next = now;
      } else if (clock.next > now + 2) {
        await waitUntil(clock.next);
      }

      if (sourceBRef.current === "current" || sourceARef.current === "current") {
        const extra = repairedRef.current.get(i);
        if (extra?.length) {
          for (const mid of extra) {
            if (!playingRef.current) break;
            const fa = sourceARef.current === "current" ? mid : frameA;
            const fb = sourceBRef.current === "current" ? mid : frameB;
            stageRef.current?.paintPair(fa, fb);
            const midMs = 1000 / Math.max(1, fps * playSpeedRef.current);
            clock.next += midMs;
            const tNow = performance.now();
            if (clock.next < tNow - midMs * 2) clock.next = tNow;
            else if (clock.next > tNow + 2) await waitUntil(clock.next);
          }
        }
      }
    };

    let firstPassStart = startFrom != null && startFrom >= a && startFrom < b ? startFrom : a;

    try {
      do {
        const clock = { next: performance.now() };
        const cache = previewCacheRef.current;
        let allCached = true;
        for (let i = firstPassStart; i <= b; i++) {
          if (!cache.has(i)) {
            allCached = false;
            break;
          }
        }

        if (allCached) {
          // Zero-decode instant RAM playback at exact FPS
          for (let i = firstPassStart; i <= b && playingRef.current; i++) {
            const origFrame = cache.get(i) ?? (await getOrig(i));
            await presentFrame(i, origFrame, clock);
          }
        } else if (sessionRef.current) {
          // O(N) sequential hardware decode for long uncached clips (avoids slow per-frame random seeks)
          const gen = streamPreviewRange(sessionRef.current, firstPassStart, b);
          try {
            for await (const { index, frame } of gen) {
              if (!playingRef.current) break;
              cacheFrame(index, frame);
              await presentFrame(index, frame, clock);
            }
          } finally {
            await gen.return(undefined);
          }
        } else {
          for (let i = firstPassStart; i <= b && playingRef.current; i++) {
            const origFrame = await getOrig(i);
            await presentFrame(i, origFrame, clock);
          }
        }
        firstPassStart = a;
      } while (loop && playLoopRef.current && playingRef.current);
    } finally {
      playingRef.current = false;
      setPlaying(false);
    }
  };

  const playRange = async (aroundJump: boolean) => {
    if (!meta) return;
    const cur = markers[selected];
    const start = aroundJump && cur ? Math.max(0, cur.afterIndex - 8) : 0;
    const end =
      aroundJump && cur ? Math.min(meta.frameCount - 1, cur.afterIndex + 10) : meta.frameCount - 1;
    const fromHere = !aroundJump && playhead != null ? playhead : undefined;
    await playWindow(start, end, playLoop, fromHere);
  };

  // Boot: probe WebGPU/WASM + restore stashed clip if tab reloaded
  useEffect(() => {
    if (recoveredRef.current) return;
    recoveredRef.current = true;
    const bootSeq = loadSeqRef.current;
    installCrashHooks();
    void probeComputeCapabilities().then((c) => {
      setCaps(c);
      dlog("caps", c);
    });
    const snap = readSnap();
    if (!snap) {
      setBooting(false);
      return;
    }
    void loadStashedClip(snap.meta?.name)
      .then((file) => {
        // User already cancelled or opened another clip while IDB was resolving
        if (loadSeqRef.current !== bootSeq) return;
        if (!file) {
          // Stale sessionStorage snap (e.g., cleared/evicted IDB or closed in another tab):
          // recover cleanly to Start screen instead of hanging on "Reloading frames…"
          clearSnap();
          keepSnapRef.current = null;
          setMeta(null);
          setPhase("idle");
          setStatus("");
          return;
        }
        keepSnapRef.current = snap;
        setMeta(snap.meta);
        setMarkers(snap.markers);
        setSelected(snap.selected);
        setThreshold(snap.threshold);
        setCadence(snap.cadence);
        setCustomPeriod(snap.customPeriod);
        setQuality(snap.quality);
        setRepairMode(snap.repairMode);
        setBlackCount(snap.blackCount);
        setColorMatch(snap.colorMatch);
        setFullRes(snap.fullRes);
        if (snap.nativeRes !== undefined) setNativeRes(snap.nativeRes);
        if (snap.ensemble !== undefined) setEnsemble(snap.ensemble);
        if (snap.midCount !== undefined) setMidCount(snap.midCount);
        if (snap.scanPreset) setScanPreset(snap.scanPreset);
        if (snap.taskMode) setTaskMode(snap.taskMode);
        if (snap.freezeMode) setFreezeMode(snap.freezeMode);
        if (snap.dropStyle) setDropStyle(snap.dropStyle);
        if (snap.autoGate !== undefined) setAutoGate(snap.autoGate);
        if (snap.skipSceneCuts !== undefined) setSkipSceneCuts(snap.skipSceneCuts);
        if (snap.backendPref) setBackendPref(snap.backendPref);
        return loadFromFileRef.current(file);
      })
      .catch((err) => {
        if (loadSeqRef.current !== bootSeq) return;
        dlog("restore.fail", { message: err instanceof Error ? err.message : String(err) });
        clearSnap();
        keepSnapRef.current = null;
        setMeta(null);
        setPhase("idle");
        setStatus("");
      })
      .finally(() => {
        if (loadSeqRef.current === bootSeq) setBooting(false);
      });
  }, []);

  useEffect(() => {
    if (!meta) return;
    writeSnap({
      meta,
      markers,
      selected,
      threshold,
      cadence,
      customPeriod,
      quality,
      repairMode,
      blackCount,
      colorMatch,
      fullRes,
      nativeRes,
      ensemble,
      midCount,
      scanPreset,
      taskMode,
      freezeMode,
      dropStyle,
      autoGate,
      skipSceneCuts,
      backendPref,
    });
  }, [
    meta,
    markers,
    selected,
    threshold,
    cadence,
    customPeriod,
    quality,
    repairMode,
    blackCount,
    colorMatch,
    fullRes,
    nativeRes,
    ensemble,
    midCount,
    scanPreset,
    taskMode,
    freezeMode,
    dropStyle,
    autoGate,
    skipSceneCuts,
    backendPref,
  ]);

  useEffect(() => {
    setBackgroundWork(bgWork);
  }, [bgWork]);

  useEffect(() => {
    if (phase === "repairing" || phase === "exporting") {
      const extra = etaText
        ? `${etaText} · keep window visible`
        : elapsed
          ? `${elapsed}s · keep window visible`
          : "keep window visible";
      updateProgressPip(status || phase, progress, extra);
    } else {
      void closeProgressPip();
    }
  }, [phase, status, progress, elapsed, etaText]);

  useEffect(() => {
    if (!busy) {
      setElapsed(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Math.max(1, Math.round((Date.now() - start) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [busy]);

  // Filmstrip horizontal auto-scroll is handled inside Filmstrip.tsx without vertical page jitter

  // Global + Repair workspace keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          setHelpOpen((v) => !v);
        }
        return;
      }
      if (e.key === "Escape") {
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
          return;
        }
        if (gotoOpen) {
          e.preventDefault();
          setGotoOpen(false);
          return;
        }
        if (telemetryOpen) {
          e.preventDefault();
          setTelemetryOpen(false);
          return;
        }
        if (peek) {
          e.preventDefault();
          setPeek(null);
          return;
        }
        if (modelsOpen) {
          e.preventDefault();
          setModelsOpen(false);
          return;
        }
        if (helpOpen) {
          e.preventDefault();
          setHelpOpen(false);
          return;
        }
        stopPlay();
        return;
      }
      if (peek) {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const order: Array<"a" | "b" | "mid"> = previewMid ? ["a", "b", "mid"] : ["a", "b"];
          const i = Math.max(0, order.indexOf(peek));
          const n = e.key === "ArrowRight" ? i + 1 : i - 1;
          setPeek(order[(n + order.length) % order.length]!);
        } else if (k === "b" && previewMid) {
          e.preventDefault();
          setPeek((p) => (p === "mid" ? "a" : "mid"));
        } else if (k === "z") {
          e.preventDefault();
          setPeekZoom((z) => (z === 1 ? 2 : 1));
        }
        return;
      }
      if (paletteOpen || gotoOpen || telemetryOpen || modelsOpen || helpOpen) return;
      if (workspace !== "repair") return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (tag === "INPUT" && (el as HTMLInputElement).type !== "range")
      ) {
        return;
      }
      if (phase !== "ready" || !meta) return;

      if (k === "z" && (e.metaKey || e.ctrlKey) && e.shiftKey) {
        e.preventDefault();
        redoNext();
        return;
      }
      if (k === "z" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        undoLast();
        return;
      }
      // Never hijack OS/browser shortcuts (⌘W, ⌘L, ⌘F, ⌘S, ⌘P, ⌘C, ⌘H, ⌘M, etc.)
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (k === "b") {
        e.preventDefault();
        setStageView("single");
        setSingleSide((s) => (s === "b" ? "a" : "b"));
      } else if (k === "w" && stageSourceOptions.length > 1) {
        e.preventDefault();
        setStageView("wipe");
      } else if (k === "v" && stageView === "wipe") {
        e.preventDefault();
        stageRef.current?.toggleWipeOrientation();
      } else if (k === "s" && stageSourceOptions.length > 1) {
        e.preventDefault();
        setStageView("sbs");
      } else if (k === "o" && stageSourceOptions.length > 1) {
        e.preventDefault();
        setStageView("onion");
      } else if (k === "d" && stageSourceOptions.length > 1) {
        e.preventDefault();
        setStageView("diff");
      } else if (k === "f" && e.shiftKey) {
        e.preventDefault();
        stageRef.current?.toggleFullscreen();
      } else if (k === "f") {
        e.preventDefault();
        setStageView("single");
      } else if (k === "p") {
        e.preventDefault();
        stageRef.current?.toggleLoupe();
      } else if (k === "h") {
        e.preventDefault();
        setFocusMode((v) => !v);
      } else if (k === "g") {
        e.preventDefault();
        setGotoOpen(true);
      } else if (k === "c" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        copyCurrentTimecode();
      } else if (k === "n") {
        e.preventDefault();
        jumpNextWarning(e.shiftKey ? -1 : 1);
      } else if (e.key === "[") {
        e.preventDefault();
        setInPoint();
      } else if (e.key === "]") {
        e.preventDefault();
        setOutPoint();
      } else if (k === "x") {
        e.preventDefault();
        setScrub(null);
      } else if (e.key === "Home") {
        e.preventDefault();
        stopPlay();
        void seekFrame(0);
      } else if (e.key === "End") {
        e.preventDefault();
        stopPlay();
        void seekFrame(meta.frameCount - 1);
      } else if (e.key === ",") {
        e.preventDefault();
        stepPlayhead(e.shiftKey ? -5 : -1);
      } else if (e.key === ".") {
        e.preventDefault();
        stepPlayhead(e.shiftKey ? 5 : 1);
      } else if (k === "m") {
        e.preventDefault();
        if (playhead != null) pickFrame(playhead);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setSelected((s) => Math.min(markers.length - 1, s + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSelected((s) => Math.max(0, s - 1));
      } else if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (playing) stopPlay();
        else if (uiMode === "studio" && scrub) void playWindow(scrub.from, scrub.to, playLoop);
        else void playRange(false);
      } else if (k === "k") {
        e.preventDefault();
        stopPlay();
      } else if (k === "l") {
        e.preventDefault();
        if (playing) setPlaySpeed((s) => (s === 1 ? 2 : 1));
        else void playRange(false);
      } else if (k === "j") {
        e.preventDefault();
        if (playing) stopPlay();
        else void playRange(true);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        removeSelected();
      } else if (k === "a") {
        e.preventDefault();
        addMarkerHere();
      } else if (k === "i") {
        e.preventDefault();
        void repairAll();
      } else if (k === "e") {
        if (hasOutput) void exportClip();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Update inspector preview frames only when drawer or lightbox is open (avoids 4K decodes on slider drag)
  useEffect(() => {
    if ((!drawerOpen && !peek) || !current || !lumas.length) return;
    let cancelled = false;
    void (async () => {
      try {
        const freezeView =
          current.kind === "freeze" || (taskMode === "freezes" && Boolean(currentRun));
        const cadenceView =
          (taskMode === "cadence" || (!freezeView && dropStyle === "seam")) && Boolean(currentCell);
        const aIdx =
          freezeView && currentRun
            ? currentRun.keep
            : cadenceView && currentCell
              ? currentCell.start
              : current.afterIndex;
        const bIdx =
          freezeView && currentRun
            ? currentRun.next
            : cadenceView && currentCell
              ? currentCell.end
              : Math.min(current.afterIndex + 1, (meta?.frameCount ?? 1) - 1);
        const a = await getOrig(aIdx);
        const b = await getOrig(bIdx);

        let mid: ImageData | null = null;
        let origAtSlot: ImageData | null = null;
        if (cadenceView && currentCell) {
          const slot =
            currentCell.slots.find((s) => replaced.has(s.outIndex)) ?? currentCell.slots[0];
          if (slot) {
            mid = replaced.get(slot.outIndex) ?? null;
            origAtSlot = await getOrig(slot.outIndex);
          }
        } else if (freezeView && currentRun) {
          const idx = current.afterIndex;
          mid = replaced.get(idx) ?? null;
          origAtSlot = await getOrig(idx);
        } else {
          mid = repaired.get(current.afterIndex)?.[0] ?? null;
          origAtSlot = a;
        }
        if (cancelled) return;
        setPreviewA(a);
        setPreviewB(b);
        setPreviewMid(mid);
        setCompareOrig(origAtSlot);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    current?.afterIndex,
    current?.kind,
    repaired,
    replaced,
    getOrig,
    lumas.length,
    meta?.frameCount,
    taskMode,
    dropStyle,
    currentRun,
    currentCell,
    drawerOpen,
    peek,
  ]);

  // Sync main monitor playhead when user explicitly switches to a different mark
  useEffect(() => {
    if (suppressPlayheadSyncRef.current) {
      suppressPlayheadSyncRef.current = false;
      return;
    }
    if (!current || playing || workspace !== "repair") return;
    const target =
      taskMode === "cadence" && currentCell
        ? currentCell.slots[0]?.outIndex ?? current.afterIndex
        : current.afterIndex;
    setPlayhead(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.afterIndex]);

  useEffect(() => {
    if (playing || workspace !== "repair" || !meta) return;
    const idx = playhead ?? current?.afterIndex ?? 0;
    void seekFrame(idx);
  }, [
    playing,
    workspace,
    uiMode,
    meta,
    playhead,
    sourceA,
    sourceB,
    repaired,
    replaced,
    takes,
    seekFrame,
  ]);

  useEffect(() => {
    if (!peek) return;
    const img = peek === "a" ? previewA : peek === "b" ? previewB : previewMid;
    paint(zoomRef.current, img);
  }, [peek, previewA, previewB, previewMid]);

  const paneALabel =
    current?.kind === "freeze"
      ? "Hold start"
      : taskMode === "cadence" && currentCell
        ? `Anchor f${currentCell.start}`
        : "Before";
  const paneBLabel =
    current?.kind === "freeze"
      ? "After hold"
      : taskMode === "cadence" && currentCell
        ? `Anchor f${currentCell.end}`
        : "Jump after";
  const paneMidLabel = previewMid
    ? current?.kind === "freeze"
      ? "Filled"
      : taskMode === "cadence"
        ? "Smoothed interior"
        : "Insert"
    : "Not repaired yet";

  const markSummary = current
    ? taskMode === "cadence" && currentCell
      ? `cell f${currentCell.start}→f${currentCell.end} (${currentCell.slots.length} smoothed)`
      : current.kind === "freeze"
        ? `freeze f${current.afterIndex}`
        : `insert after f${current.afterIndex}`
    : null;

  const applyModeSwitch = (next: TaskMode) => {
    setTaskMode(next);
    setMuteAudio(shouldMuteAudioForMode(next, dropStyle, freezeMode));
    if (lumas.length >= 3) applyDetect(lumas, { mode: next });
  };

  const switchUiMode = (next: UiMode) => {
    setUiMode(next);
    if (next === "auto") {
      setSourceA("original");
      setSourceB(hasOutput ? "current" : "original");
      if (stageView !== "single" && stageView !== "wipe") {
        setStageView(hasOutput ? "wipe" : "single");
      }
    }
  };

  // Command Palette actions (instant keyboard access to every studio capability)
  const paletteActions: PaletteAction[] = [
    {
      id: "ws-repair",
      group: "Workspace",
      label: "Switch to Repair workspace",
      run: () => setWorkspace("repair"),
    },
    {
      id: "ws-compare",
      group: "Workspace",
      label: "Switch to Compare 2 videos workspace",
      run: () => {
        stopPlay();
        setWorkspace("compare");
      },
    },
    {
      id: "ui-mode-toggle",
      group: "Workspace",
      label:
        uiMode === "auto"
          ? "Switch to Studio mode (full timeline & manual tools)"
          : "Switch to Auto mode (simple 1-click fix)",
      disabled: !meta || workspace !== "repair",
      run: () => switchUiMode(uiMode === "auto" ? "studio" : "auto"),
    },
    {
      id: "focus-toggle",
      group: "View",
      label: focusMode ? "Exit Focus mode (show sidebar)" : "Enter Focus mode (hide sidebar)",
      shortcut: "H",
      disabled: !meta || workspace !== "repair",
      run: () => setFocusMode((v) => !v),
    },
    {
      id: "goto",
      group: "Navigate",
      label: "Go to Frame or Timecode…",
      shortcut: "G",
      disabled: !meta || workspace !== "repair",
      run: () => setGotoOpen(true),
    },
    {
      id: "copy-tc",
      group: "Navigate",
      label: "Copy current frame & SMPTE timecode",
      shortcut: "C",
      disabled: !meta || workspace !== "repair",
      run: copyCurrentTimecode,
    },
    {
      id: "telemetry",
      group: "Analyze",
      label: "Open Clip Telemetry & Forensic Analysis",
      disabled: !meta,
      run: () => setTelemetryOpen(true),
    },
    {
      id: "view-wipe",
      group: "Monitor",
      label: "Switch monitor to Split Wipe",
      shortcut: "W",
      disabled: stageSourceOptions.length < 2,
      run: () => setStageView("wipe"),
    },
    {
      id: "view-onion",
      group: "Monitor",
      label: "Switch monitor to Onion Skin (50%)",
      shortcut: "O",
      disabled: stageSourceOptions.length < 2,
      run: () => setStageView("onion"),
    },
    {
      id: "view-blink",
      group: "Monitor",
      label: "Switch monitor to Auto-Blink (A↔B)",
      disabled: stageSourceOptions.length < 2,
      run: () => setStageView("blink"),
    },
    {
      id: "view-diff",
      group: "Monitor",
      label: "Switch monitor to Diff Heatmap",
      shortcut: "D",
      disabled: stageSourceOptions.length < 2,
      run: () => setStageView("diff"),
    },
    {
      id: "loupe",
      group: "Monitor",
      label: "Toggle Pixel RGB / Luma Inspector",
      shortcut: "P",
      disabled: !meta || workspace !== "repair",
      run: () => stageRef.current?.toggleLoupe(),
    },
    {
      id: "snapshot",
      group: "Monitor",
      label: "Save Monitor Snapshot PNG",
      disabled: !meta || workspace !== "repair",
      run: () => stageRef.current?.captureSnapshot(),
    },
    {
      id: "save-take",
      group: "Repair",
      label: "Save current output as a Render Take",
      disabled: !hasOutput,
      run: () => saveCurrentTake(),
    },
    {
      id: "preset-draft",
      group: "Preset",
      label: "Apply Draft 480p preset (fast preview)",
      run: () => applyQualityPreset("draft"),
    },
    {
      id: "preset-balanced",
      group: "Preset",
      label: "Apply Balanced Native preset (RIFE 4.26)",
      run: () => applyQualityPreset("balanced"),
    },
    {
      id: "preset-master",
      group: "Preset",
      label: "Apply Master Ensemble preset (RIFE 4.26)",
      run: () => applyQualityPreset("master"),
    },
    {
      id: "export-resolve",
      group: "Export",
      label: "Export DaVinci Resolve Markers (.csv)",
      disabled: !meta,
      run: () => exportNleMarkers("resolve-csv"),
    },
    {
      id: "export-edl",
      group: "Export",
      label: "Export CMX 3600 EDL (.edl)",
      disabled: !meta,
      run: () => exportNleMarkers("edl"),
    },
    {
      id: "export-xml",
      group: "Export",
      label: "Export Premiere / FCP XML Markers (.xml)",
      disabled: !meta,
      run: () => exportNleMarkers("xml"),
    },
    {
      id: "copy-qa",
      group: "Export",
      label: "Copy QA Summary as Markdown",
      disabled: !meta,
      run: copyQaMarkdown,
    },
    {
      id: "save-project",
      group: "Project",
      label: "Save Dropstitch Project (.dropstitch.json)",
      disabled: !meta,
      run: saveProjectFile,
    },
    {
      id: "theme-toggle",
      group: "View",
      label: theme === "light" ? "Switch to Dark theme" : "Switch to Light theme",
      run: () => setTheme((t) => (t === "light" ? "dark" : "light")),
    },
    {
      id: "download-log",
      group: "System",
      label: "Download Session Debug Log",
      run: downloadLog,
    },
    {
      id: "models-modal",
      group: "System",
      label: "Open Local Compute & Model Cache Manager",
      run: () => setModelsOpen(true),
    },
    {
      id: "reset-worker",
      group: "System",
      label: "Reset AI Worker (free GPU / WASM memory)",
      run: () => {
        resetAiWorker();
        pushToast("AI worker reset — GPU/WASM memory freed.", "ok");
      },
    },
    {
      id: "help",
      group: "System",
      label: "Open Keyboard Shortcuts & Reference",
      shortcut: "?",
      run: () => setHelpOpen(true),
    },
  ];

  const compareSlotCount = (compareA ? 1 : 0) + (compareB ? 1 : 0);

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <GlobalDropOverlay
        workspace={workspace}
        hasActiveClip={Boolean(meta && sourceFileRef.current)}
        disabled={busy}
        onDropRepair={(file) => void loadFromFile(file)}
        onDropComparePair={openComparePair}
        onDropCompareSlot={openCompareSlotFromDrop}
        onInvalidDrop={(msg) => setError(msg)}
      />

      <header className="sticky top-0 z-30 h-[52px] border-b border-border bg-surface/95 backdrop-blur-md">
        <div className="flex h-full items-center justify-between gap-2 px-3.5 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-8 lg:px-10">
          {/* Left: Brand + Scissors icon */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border-strong bg-bg text-fg">
              <Scissors className="size-3.5" />
            </span>
            <div className="flex min-w-0 items-baseline gap-2 leading-none">
              <span className="truncate text-[14.5px] font-semibold tracking-[-0.02em] text-fg">
                Dropstitch
              </span>
              <a
                href="https://x.com/begtinOji"
                target="_blank"
                rel="noopener noreferrer"
                title="Follow @begtinOji on X"
                className="hidden truncate text-xs font-normal text-subtle underline-offset-2 transition-colors hover:text-fg hover:underline sm:inline"
              >
                by @begtinOji
              </a>
            </div>
          </div>

          {/* Center: Workspace Switcher (dead-center on sm+ screens, clean flex on mobile) */}
          <nav
            aria-label="Workspace mode"
            className="flex h-8 shrink-0 items-center rounded-[9px] border border-border bg-bg p-[3px]"
          >
            <button
              type="button"
              onClick={() => setWorkspace("repair")}
              className={cn(
                "inline-flex h-6 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium transition-colors sm:px-3",
                workspace === "repair"
                  ? "ds-seg-active"
                  : "text-muted hover:text-fg",
              )}
            >
              Repair
            </button>
            <button
              type="button"
              onClick={() => {
                stopPlay();
                setWorkspace("compare");
              }}
              className={cn(
                "inline-flex h-6 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium transition-colors sm:px-3",
                workspace === "compare"
                  ? "ds-seg-active"
                  : "text-muted hover:text-fg",
              )}
            >
              Compare
              {compareSlotCount > 0 ? (
                <span className="text-[11px] font-medium text-ok tabular-nums">
                  {compareSlotCount}/2
                </span>
              ) : null}
            </button>
          </nav>

          {/* Right Utilities — strict 32px (h-8) height parity across all controls */}
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            {meta && workspace === "repair" ? (
              <div
                role="group"
                aria-label="Interface mode"
                className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]"
              >
                <button
                  type="button"
                  onClick={() => switchUiMode("auto")}
                  title="Auto mode — 1-click fix with clean Before / After comparison"
                  className={cn(
                    "inline-flex h-6 items-center rounded-[6px] px-2.5 text-xs font-medium transition-colors",
                    uiMode === "auto"
                      ? "ds-seg-active"
                      : "text-muted hover:text-fg",
                  )}
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => switchUiMode("studio")}
                  title="Studio mode — motion scope, filmstrip, manual marks & NLE export"
                  className={cn(
                    "inline-flex h-6 items-center rounded-[6px] px-2.5 text-xs font-medium transition-colors",
                    uiMode === "studio"
                      ? "ds-seg-active"
                      : "text-muted hover:text-fg",
                  )}
                >
                  Studio
                </button>
              </div>
            ) : null}

            {uiMode === "studio" && meta ? (
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                title="Command Palette (⌘K)"
                className="hidden h-8 items-center gap-1 rounded-[8px] border border-border bg-surface px-2 text-xs font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg md:inline-flex"
              >
                <Command className="size-3" />K
              </button>
            ) : null}

            {meta && workspace === "repair" && uiMode === "studio" ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setFocusMode((v) => !v)}
                title={focusMode ? "Show sidebar (H)" : "Focus mode — hide sidebar (H)"}
                className="hidden lg:inline-flex"
              >
                {focusMode ? (
                  <PanelRightOpen className="size-4" />
                ) : (
                  <PanelRightClose className="size-4" />
                )}
              </Button>
            ) : null}

            <button
              type="button"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              className="inline-flex size-8 items-center justify-center rounded-[8px] border border-border bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              {theme === "light" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
            </button>

            <Button variant="ghost" size="sm" onClick={() => setHelpOpen(true)} title="Help (?)">
              <CircleHelp className="size-4" />
              <span className="hidden sm:inline">Help</span>
            </Button>

            {meta && workspace === "repair" ? (
              <>
                <FileOpen
                  onFile={(file) => void loadFromFile(file)}
                  onFiles={(files) => {
                    if (files.length >= 2) openComparePair(files[0]!, files[1]!);
                  }}
                  multiple
                  size="sm"
                  label="Open"
                  variant="secondary"
                  disabled={busy}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={reset}
                  disabled={phase === "repairing" || phase === "exporting"}
                  title="Close clip and return to start"
                  aria-label="Close clip"
                >
                  <X className="size-4" />
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </header>

      <main className="min-h-[calc(100dvh-52px)]">
        {error ? (
          <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-danger/40 bg-surface px-3.5 py-2.5 text-xs text-fg">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="size-4 shrink-0 text-danger" />
                <p className="min-w-0">{error}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={copyDiagnostics}
                  className="inline-flex items-center gap-1 rounded border border-border bg-bg px-2 py-1 text-[11px] font-medium text-muted hover:text-fg"
                >
                  <ClipboardCopy className="size-3" /> Copy diagnostics
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetAiWorker();
                    setError(null);
                    pushToast("AI worker reset", "ok");
                  }}
                  className="rounded border border-border bg-bg px-2 py-1 text-[11px] font-medium text-muted hover:text-fg"
                >
                  Reset worker
                </button>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                  className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {workspace === "compare" ? (
          <div className="flex min-h-[calc(100dvh-52px)] w-full flex-col px-5 py-5 sm:px-8 lg:px-10">
            <CompareWorkspace
              clipA={compareA}
              clipB={compareB}
              onSetClipA={(f) => setCompareClipA(f)}
              onSetClipB={(f) => setCompareClipB(f)}
              onSetPair={openComparePair}
              onSwap={swapCompareSlots}
              onClearSlot={clearCompareSlot}
              onSendToRepair={(f) => void loadFromFile(f)}
              repairClipName={meta?.name ?? null}
              hasRepairExport={Boolean(
                sourceFileRef.current && download && !download.name.endsWith(".zip"),
              )}
              onLoadRepairPair={loadRepairExportToCompare}
              onNotify={(m) => pushToast(m, "ok")}
            />
          </div>
        ) : booting && !meta ? (
          <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
            <Restoring status="Starting…" progress={0} name="" onCancel={reset} />
          </div>
        ) : !meta ? (
          <IdleView
            onFile={(file) => void loadFromFile(file)}
            onComparePair={openComparePair}
            onOpenCompare={() => setWorkspace("compare")}
            reading={phase === "reading"}
            status={liveStatus}
            progress={progress}
            caps={caps}
          />
        ) : !lumas.length ? (
          <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
            <Restoring
              status={liveStatus || "Reloading frames…"}
              progress={progress}
              name={meta.name}
              onCancel={reset}
            />
          </div>
        ) : uiMode === "auto" ? (
          /* Turnkey Auto Mode: full-height airy stage + docked clean right rail */
          <div className="grid min-h-[calc(100dvh-52px)] lg:h-[calc(100dvh-52px)] lg:grid-cols-[minmax(0,1fr)_344px]">
            <section className="flex min-h-0 min-w-0 flex-col p-4 sm:px-7 sm:py-5">
              <StageMonitor
                ref={stageRef}
                simpleMode
                markerFrames={markers.map((m) => m.afterIndex)}
                repairedFrames={repairedFramesSorted}
                onSeekFrame={(f) => {
                  stopPlay();
                  void seekFrame(f);
                }}
                meta={meta}
                outFrames={outFrames}
                fps={fps}
                markSummary={markSummary}
                frameOrigin={currentFrameOrigin}
                playhead={playhead}
                timecodeFormat={timecodeFormat}
                onCycleTimecodeFormat={() => setTimecodeFormat((f) => nextTimecodeFormat(f))}
                onCopyTimecode={copyCurrentTimecode}
                scrub={scrub}
                onClearScrub={() => setScrub(null)}
                onSetIn={setInPoint}
                onSetOut={setOutPoint}
                playing={playing}
                busy={busy}
                playSpeed={playSpeed}
                onPlaySpeed={setPlaySpeed}
                playLoop={playLoop}
                onPlayLoop={setPlayLoop}
                viewMode={stageView}
                onViewMode={setStageView}
                singleSide={singleSide}
                onSingleSide={setSingleSide}
                guides="off"
                onGuides={setGuides}
                sourceA="original"
                sourceB={hasOutput && !busy ? "current" : "original"}
                sourceOptions={
                  hasOutput && !busy
                    ? [
                        { id: "original", label: "Before" },
                        { id: "current", label: "After" },
                      ]
                    : [{ id: "original", label: "Before" }]
                }
                onSourceA={setSourceA}
                onSourceB={setSourceB}
                onSwapSources={() => {
                  setSourceA(sourceB);
                  setSourceB(sourceA);
                }}
                canSaveTake={false}
                takes={takes}
                onSaveTake={() => saveCurrentTake()}
                onPlaySelection={() =>
                  scrub && void playWindow(scrub.from, scrub.to, playLoop)
                }
                onPlayJump={() => void playRange(true)}
                onPlayAll={() => void playRange(false)}
                onStop={stopPlay}
                onStep={stepPlayhead}
                onSnapshotSaved={(name) => pushToast(`Saved snapshot ${name}`, "ok")}
              />
            </section>

            <AutoRepairPanel
              meta={meta}
              diagnosis={diagnosis}
              taskMode={taskMode}
              markers={markers}
              sceneCuts={sceneCuts}
              cadenceCells={cadenceCells}
              busy={busy}
              phase={phase}
              progress={progress}
              status={liveStatus}
              etaText={etaText}
              modelLoad={modelLoad}
              caps={caps}
              backendPref={backendPref}
              lastBackend={lastBackend}
              autoPreset={autoPreset}
              customQualityLabel={customAutoQualityLabel}
              onAutoPreset={applyAutoPreset}
              quality={quality}
              dropStyle={dropStyle}
              onDropStyle={(s) => {
                setDropStyle(s);
                setMuteAudio(shouldMuteAudioForMode(taskMode, s, freezeMode));
                clearOutputs();
              }}
              hasOutput={hasOutput}
              settingsChanged={outputSettingsDiffer}
              repairedCount={repairedCount}
              postRepairQa={postRepairQa}
              download={download}
              onFix={() => void repairAll()}
              onCancel={cancelRepair}
              onClearRepair={handleClearRepair}
              onDownloadMp4={() => void exportClip({ autoDownload: true })}
              onDownloadReviewMp4={() =>
                void exportClientReview("wipe", { speed: 0.5, autoDownload: true })
              }
              onOpenStudio={() => switchUiMode("studio")}
            />
          </div>
        ) : (
          <div
            className={cn(
              "grid min-h-[calc(100dvh-52px)]",
              focusMode ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_344px]",
            )}
          >
            <section className="min-w-0 p-4 sm:px-6 sm:py-4">
              {diagnosis && !triageDismissed ? (
                <TriageBanner
                  diagnosis={diagnosis}
                  currentMode={taskMode}
                  busy={busy}
                  onApplyMode={applyModeSwitch}
                  onDismiss={() => setTriageDismissed(true)}
                />
              ) : null}

              <div className="overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface p-3.5 shadow-[var(--ds-card-shadow)] sm:p-4">
                  <StageMonitor
                    ref={stageRef}
                    focusMode={focusMode}
                    markerFrames={markers.map((m) => m.afterIndex)}
                    repairedFrames={repairedFramesSorted}
                    onSeekFrame={(f) => {
                      stopPlay();
                      void seekFrame(f);
                    }}
                    meta={meta}
                    outFrames={outFrames}
                    fps={fps}
                    markSummary={markSummary}
                    frameOrigin={currentFrameOrigin}
                    playhead={playhead}
                    timecodeFormat={timecodeFormat}
                    onCycleTimecodeFormat={() => setTimecodeFormat((f) => nextTimecodeFormat(f))}
                    onCopyTimecode={copyCurrentTimecode}
                    scrub={scrub}
                    onClearScrub={() => setScrub(null)}
                    onSetIn={setInPoint}
                    onSetOut={setOutPoint}
                    playing={playing}
                    busy={busy}
                    playSpeed={playSpeed}
                    onPlaySpeed={setPlaySpeed}
                    playLoop={playLoop}
                    onPlayLoop={setPlayLoop}
                    viewMode={stageView}
                    onViewMode={setStageView}
                    singleSide={singleSide}
                    onSingleSide={setSingleSide}
                    guides={guides}
                    onGuides={setGuides}
                    sourceA={sourceA}
                    sourceB={sourceB}
                    sourceOptions={stageSourceOptions}
                    onSourceA={setSourceA}
                    onSourceB={setSourceB}
                    onSwapSources={() => {
                      setSourceA(sourceB);
                      setSourceB(sourceA);
                    }}
                    canSaveTake={hasOutput}
                    takes={takes}
                    onSaveTake={() => saveCurrentTake()}
                    onPlaySelection={() =>
                      scrub && void playWindow(scrub.from, scrub.to, playLoop)
                    }
                    onPlayJump={() => void playRange(true)}
                    onPlayAll={() => void playRange(false)}
                    onStop={stopPlay}
                    onStep={stepPlayhead}
                    onSnapshotSaved={(name) => pushToast(`Saved snapshot ${name}`, "ok")}
                  />

                  {/* Motion Jump Scope */}
                  <div className="mt-3 rounded-[var(--radius-md)] border border-border bg-[var(--ds-well)] p-3">
                    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-xs font-medium text-muted">Motion scope</p>
                      <p className="text-xs text-fg tabular-nums">
                        {current ? (
                          <>
                            selected f{current.afterIndex}
                            {timecodeFormat !== "frames" ? (
                              <span className="text-subtle">
                                {" "}
                                · {formatTimecode(current.afterIndex, fps, timecodeFormat)}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-subtle">no mark selected</span>
                        )}
                        {playhead != null ? (
                          <span className="text-subtle"> · head f{playhead}</span>
                        ) : null}
                      </p>
                    </div>
                    <ScoreGraph
                      scores={scores}
                      scoresAfter={postRepairQa?.scoresAfter ?? null}
                      markers={markers}
                      sceneCuts={sceneCuts}
                      cadenceCells={cadenceCells}
                      frameQa={frameQa}
                      threshold={threshold}
                      selectedAfter={current?.afterIndex ?? null}
                      fps={fps}
                      onSeek={(i) => {
                        stopPlay();
                        setFilmJumpSeq((n) => n + 1);
                        void seekFrame(i);
                      }}
                      onToggleMark={pickFrame}
                      selection={scrub}
                      onSelect={(range) => {
                        setScrub(range);
                        if (range) setFilmJumpSeq((n) => n + 1);
                      }}
                      playhead={playhead}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <GraphLegend />
                      {postRepairQa ? (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                          {postRepairQa.verdict ? (
                            <span
                              className={cn(
                                "rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium",
                                postRepairQa.verdict === "clean"
                                  ? "bg-ok/15 text-ok"
                                  : postRepairQa.verdict === "improved"
                                    ? "bg-ok/10 text-ok"
                                    : postRepairQa.verdict === "warning"
                                      ? "bg-surface-2 text-fg"
                                      : "bg-surface-2 text-muted",
                              )}
                            >
                              {postRepairQa.verdict === "clean"
                                ? "Clean"
                                : postRepairQa.verdict === "improved"
                                  ? "Improved"
                                  : postRepairQa.verdict === "warning"
                                    ? "Check QA"
                                    : "Unchanged"}
                            </span>
                          ) : null}
                          <span>
                            CV {postRepairQa.beforeCv.toFixed(2)} →{" "}
                            <strong className="text-ok">{postRepairQa.afterCv.toFixed(2)}</strong>
                          </span>
                          <span>
                            Peak {postRepairQa.beforePeak.toFixed(2)}× →{" "}
                            <strong className="text-ok">
                              {postRepairQa.afterPeak.toFixed(2)}×
                            </strong>
                          </span>
                          {postRepairQa.p90Before != null && postRepairQa.p90After != null ? (
                            <span>
                              p90 {postRepairQa.p90Before.toFixed(2)}× →{" "}
                              <strong className="text-ok">
                                {postRepairQa.p90After.toFixed(2)}×
                              </strong>
                            </span>
                          ) : null}
                          {postRepairQa.avgSharpRatio != null ? (
                            <span>
                              Sharp{" "}
                              <strong
                                className={postRepairQa.softCount ? "text-fg" : "text-ok"}
                              >
                                {postRepairQa.avgSharpRatio.toFixed(2)}×
                              </strong>
                            </span>
                          ) : null}
                          {postRepairQa.avgSsim != null ? (
                            <span>
                              SSIM{" "}
                              <strong className="text-ok">
                                {postRepairQa.avgSsim.toFixed(3)}
                              </strong>
                            </span>
                          ) : null}
                          {postRepairQa.gatedCount ? (
                            <span className="text-fg">Gated {postRepairQa.gatedCount}</span>
                          ) : null}
                          {postRepairQa.ghostCount ? (
                            <span className="text-fg">Ghost {postRepairQa.ghostCount}</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Live status & progress */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <p aria-live="polite" className="text-xs text-muted tabular-nums">
                      {liveStatus}
                    </p>
                    {busy && pipSupported() ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void openProgressPip()}
                      >
                        <PictureInPicture2 className="size-3.5" />
                        Pop out progress
                      </Button>
                    ) : null}
                  </div>
                  {busy ? (
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div
                        className="h-full bg-fg transition-[width] duration-200"
                        style={{ width: `${Math.round(progress * 100)}%` }}
                      />
                    </div>
                  ) : null}
                </div>

                <Filmstrip
                  filmRef={filmRef}
                  thumbSrc={thumbSrc}
                  width={meta.width}
                  height={meta.height}
                  markers={markers}
                  sceneCuts={sceneCuts}
                  cadenceCells={cadenceCells}
                  frameQa={frameQa}
                  repairedSet={repairedIndexSet}
                  selectedAfter={current?.afterIndex ?? null}
                  scrub={scrub}
                  playhead={playhead}
                  playing={playing}
                  jumpSeq={filmJumpSeq}
                  size={filmstripSize}
                  onSize={setFilmstripSize}
                  onPick={pickFrame}
                  onSeek={(i) => {
                    stopPlay();
                    setFilmJumpSeq((n) => n + 1);
                    void seekFrame(i);
                  }}
                />

                {/* Collapsible Lower Inspector Drawer (FrameInspector + MarkersPanel) */}
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setDrawerOpen((v) => !v)}
                    className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-fg"
                  >
                    {drawerOpen ? (
                      <ChevronDown className="size-3.5" />
                    ) : (
                      <ChevronRight className="size-3.5" />
                    )}
                    Frame Inspector &amp; Markers ({markers.length})
                  </button>

                  {drawerOpen ? (
                    <div className="grid items-stretch gap-3 xl:grid-cols-[minmax(0,1fr)_16.5rem]">
                      <FrameInspector
                        previewA={previewA}
                        previewB={previewB}
                        previewMid={previewMid}
                        compareOrig={compareOrig}
                        labelA={paneALabel}
                        labelB={paneBLabel}
                        labelMid={paneMidLabel}
                        qaInfo={currentQa}
                        busy={busy}
                        taskMode={taskMode}
                        currentCell={currentCell}
                        midCountOverride={current?.midCountOverride}
                        onMidCountOverride={setCurrentMidOverride}
                        onNudgeCell={nudgeCurrentCell}
                        canRetest={
                          Boolean(current) &&
                          repairMode !== "black" &&
                          !(taskMode === "freezes" && freezeMode === "remove")
                        }
                        onRetestOne={() => void testSelectedMark()}
                        onZoom={(pane) => {
                          setPeekZoom(1);
                          setPeek(pane);
                        }}
                        clipStem={meta.name.replace(/\.[^.]+$/, "")}
                        markIndex={current?.afterIndex}
                      />

                      <MarkersPanel
                        markers={markers}
                        selected={selected}
                        onSelect={setSelected}
                        taskMode={taskMode}
                        fps={fps}
                        timecodeFormat={timecodeFormat}
                        frameQa={frameQa}
                        failedSet={failedMarks}
                        scrub={scrub}
                        busy={busy}
                        canUndo={undoStack.length > 0}
                        canRedo={redoStack.length > 0}
                        onUndo={undoLast}
                        onRedo={redoNext}
                        onAdd={addMarkerHere}
                        onRemove={removeSelected}
                        onToggleReview={toggleMarkerReview}
                        onBulkKeepInRange={bulkKeepInRange}
                        onBulkDropInRange={bulkDropInRange}
                        onBulkKeepCadence={bulkKeepCadence}
                        onBulkClearAll={bulkClearAll}
                        onJumpNextWarning={jumpNextWarning}
                      />
                    </div>
                  ) : null}
                </div>
              </section>

              {!focusMode ? (
                <SidebarPanels
                  tab={inspectorTab}
                  onTab={setInspectorTab}
                  meta={meta}
                  busy={busy}
                  phase={phase}
                  taskMode={taskMode}
                  onTaskMode={applyModeSwitch}
                  threshold={threshold}
                  onThreshold={(v) => {
                    setThreshold(v);
                    if (thresholdTimerRef.current != null) {
                      window.clearTimeout(thresholdTimerRef.current);
                    }
                    if (lumas.length >= 3) {
                      thresholdTimerRef.current = window.setTimeout(() => {
                        thresholdTimerRef.current = null;
                        applyDetect(lumas, { t: v, preserveOutputs: true });
                      }, 40);
                    }
                  }}
                  scanPreset={scanPreset}
                  onScanPreset={(next) => {
                    setScanPreset(next);
                    if (lumas.length >= 3) applyDetect(lumas, { preset: next });
                  }}
                  cadence={cadence}
                  onCadence={(next) => {
                    setCadence(next);
                    if (lumas.length >= 3) applyDetect(lumas, { c: next });
                  }}
                  customPeriod={customPeriod}
                  onCustomPeriod={(v) => {
                    setCustomPeriod(v);
                    if (lumas.length >= 3) applyDetect(lumas, { p: v });
                  }}
                  skipSceneCuts={skipSceneCuts}
                  onSkipSceneCuts={(v) => {
                    setSkipSceneCuts(v);
                    if (lumas.length >= 3) applyDetect(lumas, { skipCuts: v });
                  }}
                  sceneCuts={sceneCuts}
                  inferredPeriod={inferredPeriod}
                  cadenceCells={cadenceCells}
                  cadenceStats={cadenceStats}
                  onRescan={() => applyDetect(lumas)}
                  onOpenTelemetry={() => setTelemetryOpen(true)}
                  onOpenModels={() => setModelsOpen(true)}
                  freezeMode={freezeMode}
                  onFreezeMode={(m) => {
                    setFreezeMode(m);
                    setMuteAudio(shouldMuteAudioForMode(taskMode, dropStyle, m));
                    clearOutputs();
                  }}
                  repairMode={repairMode}
                  onRepairMode={(m) => {
                    setRepairMode(m);
                    clearOutputs();
                  }}
                  dropStyle={dropStyle}
                  onDropStyle={(s) => {
                    setDropStyle(s);
                    setMuteAudio(shouldMuteAudioForMode(taskMode, s, freezeMode));
                    clearOutputs();
                  }}
                  autoGate={autoGate}
                  onAutoGate={setAutoGate}
                  quality={quality}
                  outputQuality={outputQuality}
                  settingsChanged={outputSettingsDiffer}
                  onQuality={setQuality}
                  onClearRepair={handleClearRepair}
                  onApplyPreset={applyQualityPreset}
                  backendPref={backendPref}
                  onBackendPref={setBackendPref}
                  caps={caps}
                  lastBackend={lastBackend}
                  modelLoad={modelLoad}
                  etaText={etaText}
                  nativeRes={nativeRes}
                  onNativeRes={setNativeRes}
                  ensemble={ensemble}
                  onEnsemble={setEnsemble}
                  midCount={midCount}
                  onMidCount={(v) => {
                    setMidCount(v);
                    clearOutputs();
                  }}
                  blackCount={blackCount}
                  onBlackCount={(v) => {
                    setBlackCount(v);
                    clearOutputs();
                  }}
                  colorMatch={colorMatch}
                  onColorMatch={setColorMatch}
                  blendStrength={blendStrength}
                  onBlendStrength={setBlendStrength}
                  skipAlreadyRepaired={skipAlreadyRepaired}
                  onSkipAlreadyRepaired={setSkipAlreadyRepaired}
                  markers={markers}
                  scrub={scrub}
                  failedCount={failedMarks.size}
                  takes={takes}
                  ramEstimateMb={ramEstimateMb}
                  onCompareTake={compareTakeInMonitor}
                  onPromoteTake={promoteTakeToCurrent}
                  onRenameTake={renameTake}
                  onDeleteTake={deleteTake}
                  onPurgeTakes={purgeTakes}
                  canTestOne={
                    Boolean(current) &&
                    repairMode !== "black" &&
                    !(taskMode === "freezes" && freezeMode === "remove")
                  }
                  onTestOne={() => void testSelectedMark()}
                  onRepair={(o) => void repairAll(o)}
                  onCancelRepair={cancelRepair}
                  bgWork={bgWork}
                  onBgWork={setBgWork}
                  pipOn={pipOn}
                  onPipOn={setPipOn}
                  wakeLockEnabled={wakeLockEnabled}
                  onWakeLockEnabled={setWakeLockEnabled}
                  chimeOnDone={chimeOnDone}
                  onChimeOnDone={setChimeOnDone}
                  onResetPrefs={handleResetPrefs}
                  fullRes={fullRes}
                  onFullRes={setFullRes}
                  exportQuality={exportQuality}
                  onExportQuality={setExportQuality}
                  exportCodec={exportCodec}
                  onExportCodec={setExportCodec}
                  supportedCodecs={supportedCodecs}
                  deband={deband}
                  onDeband={setDeband}
                  reviewSpeed={reviewSpeed}
                  onReviewSpeed={setReviewSpeed}
                  exportFilenameStem={exportFilenameStem}
                  onExportFilenameStem={setExportFilenameStem}
                  conformFps={conformFps}
                  onConformFps={setConformFps}
                  trimToSelection={trimToSelection}
                  onTrimToSelection={setTrimToSelection}
                  muteAudio={muteAudio}
                  onMuteAudio={setMuteAudio}
                  durationLocked={durationLocked}
                  hasOutput={hasOutput}
                  repairedCount={repairedCount}
                  outFrames={outFrames}
                  onExportMp4={() => void exportClip()}
                  onExportClientReview={(layout) => void exportClientReview(layout)}
                  onExportSequence={(fmt) => void exportSequence(fmt)}
                  onExportNle={exportNleMarkers}
                  onCopyQaMarkdown={copyQaMarkdown}
                  onDownloadReport={downloadReport}
                  onDownloadLog={downloadLog}
                  onSaveProject={saveProjectFile}
                  onLoadProject={loadProjectFile}
                  onCompareExported={loadRepairExportToCompare}
                  download={download}
                />
              ) : null}
          </div>
        )}
      </main>

      {/* Upgraded Lightbox (1×/2× zoom, B flip, QA readout) */}
      {peek ? (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/88 p-4 backdrop-blur-xs"
          onClick={() => setPeek(null)}
        >
          <div
            className="mb-3 flex flex-wrap items-center gap-3 font-mono text-xs text-white/85"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              {peek === "a" ? paneALabel : peek === "b" ? paneBLabel : paneMidLabel}
            </span>
            {currentQa && peek === "mid" ? (
              <span className={currentQa.softWarning ? "text-warn" : "text-ok"}>
                Sharp {currentQa.sharpRatio.toFixed(2)}×
                {typeof currentQa.ssim === "number" ? ` · SSIM ${currentQa.ssim.toFixed(3)}` : ""}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setPeekZoom((z) => (z === 1 ? 2 : 1))}
              className="rounded border border-white/25 px-2 py-0.5 text-[11px] hover:bg-white/10"
            >
              Zoom {peekZoom}× (Z)
            </button>
            <span className="text-white/50">← → switch · B flip · Esc close</span>
            <button
              type="button"
              onClick={() => setPeek(null)}
              aria-label="Close lightbox"
              className="inline-flex size-7 items-center justify-center rounded-[6px] border border-white/20 text-white/80 hover:bg-white/10 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <div
            className="max-h-[86vh] max-w-[92vw] overflow-auto rounded-md bg-black shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <canvas
              ref={zoomRef}
              onClick={() => setPeekZoom((z) => (z === 1 ? 2 : 1))}
              className="cursor-zoom-in block bg-black"
              style={{
                maxHeight: peekZoom === 1 ? "84vh" : "none",
                maxWidth: peekZoom === 1 ? "90vw" : "none",
                transform: peekZoom === 2 ? "scale(2)" : undefined,
                transformOrigin: "top left",
              }}
            />
          </div>
        </div>
      ) : null}

      {paletteOpen ? (
        <CommandPalette actions={paletteActions} onClose={() => setPaletteOpen(false)} />
      ) : null}
      {gotoOpen && meta ? (
        <GoToFrameModal
          fps={fps}
          maxFrame={meta.frameCount - 1}
          currentFrame={playhead ?? current?.afterIndex ?? 0}
          onJump={(f) => {
            stopPlay();
            void seekFrame(f);
          }}
          onClose={() => setGotoOpen(false)}
        />
      ) : null}
      {telemetryOpen && meta ? (
        <ClipTelemetryModal
          meta={meta}
          diagnosis={diagnosis}
          sceneCuts={sceneCuts}
          onJumpFrame={(f) => {
            stopPlay();
            void seekFrame(f);
          }}
          onClose={() => setTelemetryOpen(false)}
        />
      ) : null}
      {helpOpen ? <HelpOverlay onClose={() => setHelpOpen(false)} /> : null}
      {modelsOpen ? (
        <ModelManagerModal
          caps={caps}
          benchmarks={benchmarks}
          onResetWorker={() => {
            resetAiWorker();
            pushToast("AI worker reset — GPU/WASM memory freed.", "ok");
          }}
          onClose={() => setModelsOpen(false)}
        />
      ) : null}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
