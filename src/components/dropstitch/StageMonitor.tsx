import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeftRight,
  ArrowUpDown,
  BookmarkPlus,
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Eye,
  Flame,
  FlipVertical2,
  Grid3x3,
  Layers,
  LayoutGrid,
  Maximize,
  Minimize,
  Pipette,
  Play,
  Sparkles,
  Square,
  ZoomIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { durationLabel, formatTimecode } from "@/lib/dropstitch/format";
import { buildDiffHeatmapPreview } from "@/lib/dropstitch/qa";
import type {
  ClipMeta,
  DiffGain,
  FrameOriginTag,
  GuideMode,
  PlaybackSpeed,
  RepairTake,
  StageViewMode,
  TimecodeFormat,
  WipeOrientation,
} from "@/lib/dropstitch/types";

export interface StageSourceOption {
  id: string;
  label: string;
}

export interface StageMonitorHandle {
  paintPair: (imgA: ImageData | null, imgB: ImageData | null) => void;
  captureSnapshot: () => void;
  toggleFullscreen: () => void;
  toggleLoupe: () => void;
  toggleWipeOrientation: () => void;
}

type ZoomChoice = "fit" | "1:1" | 2 | 3 | 4;

interface LoupeSample {
  x: number;
  y: number;
  px: number;
  py: number;
  a: { r: number; g: number; b: number; luma: number; hex: string };
  b?: { r: number; g: number; b: number; luma: number; hex: string };
}

const blitA: { c: HTMLCanvasElement | null } = { c: null };
const blitB: { c: HTMLCanvasElement | null } = { c: null };

function putBlit(holder: { c: HTMLCanvasElement | null }, img: ImageData): HTMLCanvasElement {
  let c = holder.c;
  if (!c) {
    c = document.createElement("canvas");
    holder.c = c;
  }
  if (c.width !== img.width || c.height !== img.height) {
    c.width = img.width;
    c.height = img.height;
  }
  c.getContext("2d")!.putImageData(img, 0, 0);
  return c;
}

function samplePixel(img: ImageData, px: number, py: number) {
  const x = Math.max(0, Math.min(img.width - 1, px));
  const y = Math.max(0, Math.min(img.height - 1, py));
  const o = (y * img.width + x) * 4;
  const r = img.data[o] ?? 0;
  const g = img.data[o + 1] ?? 0;
  const b = img.data[o + 2] ?? 0;
  const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const hex =
    "#" +
    [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  return { r, g, b, luma, hex };
}

function computeRect(
  srcW: number,
  srcH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  zoom: ZoomChoice,
  panX: number,
  panY: number,
) {
  const baseScale = Math.min(boxW / srcW, boxH / srcH);
  const scale = zoom === "fit" ? baseScale : zoom === "1:1" ? 1 : baseScale * zoom;
  const w = srcW * scale;
  const h = srcH * scale;
  const dx = boxX + (boxW - w) / 2 + panX;
  const dy = boxY + (boxH - h) / 2 + panY;
  return { dx, dy, w, h, scale };
}

function drawFitted(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  zoom: ZoomChoice,
  panX: number,
  panY: number,
) {
  const { dx, dy, w, h } = computeRect(
    src.width,
    src.height,
    boxX,
    boxY,
    boxW,
    boxH,
    zoom,
    panX,
    panY,
  );
  ctx.imageSmoothingEnabled = zoom !== 4;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, dx, dy, w, h);
}

function drawGuides(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  guide: GuideMode,
) {
  if (guide === "off") return;
  ctx.save();
  ctx.strokeStyle = "rgba(236, 236, 230, 0.28)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  if (guide === "thirds") {
    for (const f of [1 / 3, 2 / 3]) {
      const x = Math.round(cssW * f) + 0.5;
      const y = Math.round(cssH * f) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.moveTo(0, y);
      ctx.lineTo(cssW, y);
      ctx.stroke();
    }
  } else if (guide === "crosshair") {
    const cx = Math.round(cssW / 2) + 0.5;
    const cy = Math.round(cssH / 2) + 0.5;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, cssH);
    ctx.moveTo(0, cy);
    ctx.lineTo(cssW, cy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.stroke();
  } else if (guide === "safe") {
    // 90% action safe & 80% title safe
    for (const m of [0.05, 0.1]) {
      ctx.strokeRect(
        Math.round(cssW * m) + 0.5,
        Math.round(cssH * m) + 0.5,
        Math.round(cssW * (1 - 2 * m)),
        Math.round(cssH * (1 - 2 * m)),
      );
    }
  }
  ctx.restore();
}

const GUIDE_CYCLE: GuideMode[] = ["off", "thirds", "crosshair", "safe"];
const GUIDE_LABEL: Record<GuideMode, string> = {
  off: "Guides off",
  thirds: "Thirds",
  crosshair: "Crosshair",
  safe: "Safe 90/80%",
};

export const StageMonitor = forwardRef<
  StageMonitorHandle,
  {
    meta: ClipMeta;
    outFrames: number;
    fps: number;
    markSummary: string | null;
    frameOrigin: FrameOriginTag;
    playhead: number | null;
    timecodeFormat: TimecodeFormat;
    onCycleTimecodeFormat: () => void;
    onCopyTimecode: () => void;
    scrub: { from: number; to: number } | null;
    onClearScrub: () => void;
    onSetIn: () => void;
    onSetOut: () => void;
    playing: boolean;
    busy: boolean;
    playSpeed: PlaybackSpeed;
    onPlaySpeed: (s: PlaybackSpeed) => void;
    playLoop: boolean;
    onPlayLoop: (v: boolean) => void;
    viewMode: StageViewMode;
    onViewMode: (m: StageViewMode) => void;
    singleSide: "a" | "b";
    onSingleSide: (s: "a" | "b") => void;
    guides: GuideMode;
    onGuides: (g: GuideMode) => void;
    sourceA: string;
    sourceB: string;
    sourceOptions: StageSourceOption[];
    onSourceA: (id: string) => void;
    onSourceB: (id: string) => void;
    onSwapSources: () => void;
    canSaveTake: boolean;
    takes: RepairTake[];
    onSaveTake: () => void;
    onPlaySelection: () => void;
    onPlayJump: () => void;
    onPlayAll: () => void;
    onStop: () => void;
    onStep: (delta: number) => void;
    onSnapshotSaved?: (name: string) => void;
    simpleMode?: boolean;
    focusMode?: boolean;
    markerFrames?: number[];
    repairedFrames?: number[];
    onSeekFrame?: (frame: number) => void;
  }
>(function StageMonitor(props, ref) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const lastPairRef = useRef<{ a: ImageData | null; b: ImageData | null }>({ a: null, b: null });

  const [wipePos, setWipePos] = useState(0.5);
  const [wipeOrient, setWipeOrient] = useState<WipeOrientation>("vertical");
  const [diffGain, setDiffGain] = useState<DiffGain>(4);
  const [diffStats, setDiffStats] = useState<{ changedPct: number; maxDelta: number } | null>(null);
  const [blinkPhase, setBlinkPhase] = useState<"a" | "b">("b");
  const [zoom, setZoom] = useState<ZoomChoice>("fit");
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [loupeOn, setLoupeOn] = useState(false);
  const [loupe, setLoupe] = useState<LoupeSample | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const dragRef = useRef<
    | { kind: "wipe" }
    | { kind: "pan"; sx: number; sy: number; ox: number; oy: number }
    | null
  >(null);

  const wipePosRef = useRef(wipePos);
  const wipeOrientRef = useRef(wipeOrient);
  const diffGainRef = useRef(diffGain);
  const blinkPhaseRef = useRef(blinkPhase);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const viewModeRef = useRef(props.viewMode);
  const singleSideRef = useRef(props.singleSide);
  const guidesRef = useRef(props.guides);

  wipePosRef.current = wipePos;
  wipeOrientRef.current = wipeOrient;
  diffGainRef.current = diffGain;
  blinkPhaseRef.current = blinkPhase;
  zoomRef.current = zoom;
  panRef.current = pan;
  viewModeRef.current = props.viewMode;
  singleSideRef.current = props.singleSide;
  guidesRef.current = props.guides;

  // Auto-blink 2.5 Hz timer when in "blink" mode
  useEffect(() => {
    if (props.viewMode !== "blink") return;
    const id = window.setInterval(() => {
      setBlinkPhase((p) => (p === "a" ? "b" : "a"));
    }, 400);
    return () => window.clearInterval(id);
  }, [props.viewMode]);

  const renderNow = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { a, b } = lastPairRef.current;
    const activeSide =
      viewModeRef.current === "blink" ? blinkPhaseRef.current : singleSideRef.current;
    const primary = activeSide === "b" ? b ?? a : a ?? b;
    if (!primary) return;

    const cssW = Math.max(1, canvas.clientWidth || primary.width);
    const cssH = Math.max(1, canvas.clientHeight || primary.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const tw = Math.floor(cssW * dpr);
    const th = Math.floor(cssH * dpr);
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#090a0c";
    ctx.fillRect(0, 0, cssW, cssH);

    const mode = viewModeRef.current;
    const z = zoomRef.current;
    const { x: px, y: py } = panRef.current;

    if (mode === "single" || mode === "blink") {
      const src = putBlit(blitA, primary);
      drawFitted(ctx, src, 0, 0, cssW, cssH, z, px, py);
      drawGuides(ctx, cssW, cssH, guidesRef.current);
      return;
    }

    const leftImg = a ?? b!;
    const rightImg = b ?? a!;

    if (mode === "wipe") {
      const srcL = putBlit(blitA, leftImg);
      const srcR = putBlit(blitB, rightImg);
      if (wipeOrientRef.current === "vertical") {
        const cutX = Math.round(cssW * wipePosRef.current);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, cutX, cssH);
        ctx.clip();
        drawFitted(ctx, srcL, 0, 0, cssW, cssH, z, px, py);
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.rect(cutX, 0, cssW - cutX, cssH);
        ctx.clip();
        drawFitted(ctx, srcR, 0, 0, cssW, cssH, z, px, py);
        ctx.restore();
      } else {
        const cutY = Math.round(cssH * wipePosRef.current);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, cssW, cutY);
        ctx.clip();
        drawFitted(ctx, srcL, 0, 0, cssW, cssH, z, px, py);
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, cutY, cssW, cssH - cutY);
        ctx.clip();
        drawFitted(ctx, srcR, 0, 0, cssW, cssH, z, px, py);
        ctx.restore();
      }
      drawGuides(ctx, cssW, cssH, guidesRef.current);
      return;
    }

    if (mode === "onion") {
      const srcA = putBlit(blitA, leftImg);
      const srcB = putBlit(blitB, rightImg);
      drawFitted(ctx, srcA, 0, 0, cssW, cssH, z, px, py);
      ctx.save();
      ctx.globalAlpha = 0.5;
      drawFitted(ctx, srcB, 0, 0, cssW, cssH, z, px, py);
      ctx.restore();
      drawGuides(ctx, cssW, cssH, guidesRef.current);
      return;
    }

    if (mode === "sbs") {
      const gap = 4;
      const halfW = (cssW - gap) / 2;
      const srcL = putBlit(blitA, leftImg);
      const srcR = putBlit(blitB, rightImg);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, halfW, cssH);
      ctx.clip();
      drawFitted(ctx, srcL, 0, 0, halfW, cssH, z, px, py);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(halfW + gap, 0, halfW, cssH);
      ctx.clip();
      drawFitted(ctx, srcR, halfW + gap, 0, halfW, cssH, z, px, py);
      ctx.restore();

      ctx.fillStyle = "rgba(236,236,230,0.14)";
      ctx.fillRect(halfW, 0, gap, cssH);
      return;
    }

    if (mode === "diff") {
      const res = buildDiffHeatmapPreview(leftImg, rightImg, diffGainRef.current, 960);
      const src = putBlit(blitA, res.image);
      drawFitted(ctx, src, 0, 0, cssW, cssH, z, px, py);
      setDiffStats((prev) =>
        prev &&
        prev.maxDelta === res.maxDelta &&
        Math.abs(prev.changedPct - res.changedPct) < 0.05
          ? prev
          : { changedPct: res.changedPct, maxDelta: res.maxDelta },
      );
      drawGuides(ctx, cssW, cssH, guidesRef.current);
    }
  };

  const captureSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const stem = props.meta.name.replace(/\.[^.]+$/, "");
      const frameTag = props.playhead != null ? `f${props.playhead}` : "preview";
      const name = `${stem}-${frameTag}-${props.viewMode}.png`;
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
      props.onSnapshotSaved?.(name);
    }, "image/png");
  };

  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  useImperativeHandle(ref, () => ({
    paintPair(imgA, imgB) {
      lastPairRef.current = { a: imgA, b: imgB };
      renderNow();
    },
    captureSnapshot,
    toggleFullscreen,
    toggleLoupe: () => setLoupeOn((v) => !v),
    toggleWipeOrientation: () =>
      setWipeOrient((o) => (o === "vertical" ? "horizontal" : "vertical")),
  }));

  useEffect(() => {
    renderNow();
  }, [props.viewMode, props.singleSide, props.guides, wipePos, wipeOrient, diffGain, blinkPhase, zoom, pan, isFullscreen]);

  useEffect(() => {
    const onFs = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      setIsFullscreen(fsEl === wrapRef.current);
      window.requestAnimationFrame(() => renderNow());
    };
    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("webkitfullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("webkitfullscreenchange", onFs);
    };
  }, []);

  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => renderNow());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Ctrl/Cmd + wheel zoom on monitor
  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const order: ZoomChoice[] = ["fit", "1:1", 2, 3, 4];
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((cur) => {
        const idx = order.indexOf(cur);
        const nextIdx = Math.max(0, Math.min(order.length - 1, idx + (e.deltaY < 0 ? 1 : -1)));
        const next = order[nextIdx]!;
        if (next === "fit") setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const labelFor = (id: string) =>
    props.sourceOptions.find((o) => o.id === id)?.label ?? id;

  const simple = Boolean(props.simpleMode);
  const hasMultipleSources = props.sourceOptions.length > 1;
  const labelA = simple ? "Before" : labelFor(props.sourceA);
  const labelB = simple ? "After" : labelFor(props.sourceB);
  const isZoomed = zoom !== "fit";

  const updateLoupeAt = (clientX: number, clientY: number) => {
    if (!loupeOn) return;
    const box = stageBoxRef.current;
    const { a, b } = lastPairRef.current;
    const refImg = a ?? b;
    if (!box || !refImg) return;
    const rect = box.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const r = computeRect(refImg.width, refImg.height, 0, 0, rect.width, rect.height, zoom, pan.x, pan.y);
    const px = Math.floor((x - r.dx) / r.scale);
    const py = Math.floor((y - r.dy) / r.scale);
    if (px < 0 || py < 0 || px >= refImg.width || py >= refImg.height) {
      setLoupe(null);
      return;
    }
    setLoupe({
      x,
      y,
      px,
      py,
      a: samplePixel(a ?? refImg, px, py),
      b: b ? samplePixel(b, px, py) : undefined,
    });
  };

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = stageBoxRef.current;
    if (!box) return;
    box.setPointerCapture(e.pointerId);
    const rect = box.getBoundingClientRect();

    if (props.viewMode === "wipe" && !e.altKey) {
      dragRef.current = { kind: "wipe" };
      const frac =
        wipeOrient === "vertical"
          ? (e.clientX - rect.left) / Math.max(1, rect.width)
          : (e.clientY - rect.top) / Math.max(1, rect.height);
      setWipePos(Math.max(0.02, Math.min(0.98, frac)));
    } else if (isZoomed) {
      dragRef.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
    }
  };

  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    updateLoupeAt(e.clientX, e.clientY);
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "wipe") {
      const box = stageBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const frac =
        wipeOrient === "vertical"
          ? (e.clientX - rect.left) / Math.max(1, rect.width)
          : (e.clientY - rect.top) / Math.max(1, rect.height);
      setWipePos(Math.max(0.02, Math.min(0.98, frac)));
    } else {
      setPan({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
    }
  };

  const onStagePointerUp = () => {
    dragRef.current = null;
  };

  const setZoomLevel = (next: ZoomChoice) => {
    setZoom(next);
    if (next === "fit") setPan({ x: 0, y: 0 });
  };

  const cycleGuide = () => {
    const idx = GUIDE_CYCLE.indexOf(props.guides);
    props.onGuides(GUIDE_CYCLE[(idx + 1) % GUIDE_CYCLE.length]!);
  };

  const originColor =
    props.frameOrigin === "SYNTHESIZED" || props.frameOrigin === "INSERTED"
      ? "bg-ok text-white"
      : props.frameOrigin === "COPIED"
        ? "bg-fg text-accent-fg"
        : props.frameOrigin === "REMOVED"
          ? "bg-danger text-white"
          : "bg-black/75 text-white/80";

  const ar = Math.max(0.25, (props.meta.width || 16) / Math.max(1, props.meta.height || 9));

  return (
    <div
      ref={wrapRef}
      className={cn(
        "ds-fs-wrap",
        isFullscreen
          ? "flex h-screen w-screen flex-col bg-bg p-4 sm:p-5"
          : simple
            ? "flex h-full min-h-0 flex-col"
            : "bg-surface",
      )}
    >
      {/* Top telemetry & View-Mode bar */}
      <div className="mb-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          {simple ? (
            <p className="truncate text-[13px] text-muted">
              <span className="font-semibold text-fg">{props.meta.name}</span>
              <span className="ml-2 text-xs text-subtle tabular-nums">
                {props.meta.width}×{props.meta.height} · {props.meta.fps} fps ·{" "}
                {durationLabel(props.outFrames, props.meta.fps)}
              </span>
            </p>
          ) : (
            <p className="truncate text-xs text-muted tabular-nums">
              <span className="font-semibold text-fg">{props.meta.name}</span> · {props.meta.width}×
              {props.meta.height} · {props.meta.frameCount}f @ {props.meta.fps} fps
            </p>
          )}
        </div>

        {simple ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {hasMultipleSources ? (
              <div
                className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]"
                role="group"
                aria-label="Before and After comparison"
              >
                <button
                  type="button"
                  onClick={() => {
                    props.onViewMode("single");
                    props.onSingleSide("a");
                  }}
                  className={cn(
                    "h-6 rounded-[6px] px-2.5 text-xs font-medium transition-colors",
                    props.viewMode === "single" && props.singleSide === "a"
                      ? "ds-seg-active"
                      : "text-muted hover:text-fg",
                  )}
                >
                  Before
                </button>
                <button
                  type="button"
                  onClick={() => props.onViewMode("wipe")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium transition-colors",
                    props.viewMode === "wipe"
                      ? "ds-seg-active"
                      : "text-muted hover:text-fg",
                  )}
                >
                  <Columns2 className="size-3" />
                  Wipe
                </button>
                <button
                  type="button"
                  onClick={() => {
                    props.onViewMode("single");
                    props.onSingleSide("b");
                  }}
                  className={cn(
                    "h-6 rounded-[6px] px-2.5 text-xs font-medium transition-colors",
                    props.viewMode === "single" && props.singleSide === "b"
                      ? "ds-seg-active"
                      : "text-muted hover:text-fg",
                  )}
                >
                  After
                </button>
              </div>
            ) : null}
            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? "Exit fullscreen (Esc / Shift+F)" : "Fullscreen (Shift+F)"}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              className="inline-flex size-8 items-center justify-center rounded-[8px] border border-border bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              {isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
            </button>
          </div>
        ) : (
        /* View modes + Utility icons (compact single-row fit at 1280px) */
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <div
            className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]"
            role="group"
            aria-label="Monitor comparison view"
          >
            {(
              [
                ["single", "Single", Eye, "Single frame (F / B flips A↔B)"],
                ["wipe", "Wipe", Columns2, "Interactive split wipe (W)"],
                ["sbs", "Side", LayoutGrid, "Side-by-side (S)"],
                ["onion", "Onion", Layers, "50% translucent overlay (O)"],
                ["blink", "Blink", Sparkles, "Auto-alternating A↔B (2.5 Hz)"],
                ["diff", "Diff", Flame, "Amplified pixel residual (D)"],
              ] as const
            ).map(([id, label, Icon, tip]) => (
              <button
                key={id}
                type="button"
                disabled={id !== "single" && !hasMultipleSources}
                onClick={() => props.onViewMode(id)}
                title={id !== "single" && !hasMultipleSources ? "Run repair first to compare Before & After" : tip}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium transition-colors",
                  props.viewMode === id
                    ? "ds-seg-active"
                    : "text-muted hover:text-fg disabled:opacity-45",
                )}
              >
                <Icon className="size-3" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            ))}
          </div>

          {props.viewMode === "wipe" && hasMultipleSources ? (
            <button
              type="button"
              onClick={() =>
                setWipeOrient((o) => (o === "vertical" ? "horizontal" : "vertical"))
              }
              title="Toggle vertical / horizontal wipe (V)"
              className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-border bg-surface px-2 text-xs text-muted hover:text-fg"
            >
              <FlipVertical2 className="size-3" />
              {wipeOrient === "vertical" ? "V" : "H"}
            </button>
          ) : null}

          {props.viewMode === "diff" && hasMultipleSources ? (
            <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px] text-[11px]">
              {([2, 4, 8, 16] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setDiffGain(g)}
                  className={cn(
                    "h-6 rounded-[6px] px-1.5 font-medium",
                    diffGain === g ? "ds-seg-active" : "text-muted hover:text-fg",
                  )}
                >
                  {g}×
                </button>
              ))}
            </div>
          ) : null}

          {/* Studio utility icons: Guides, Loupe, Snapshot, Fullscreen */}
          <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]">
            <button
              type="button"
              onClick={cycleGuide}
              title={`Guides: ${GUIDE_LABEL[props.guides]} (click to cycle)`}
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-[6px] transition-colors",
                props.guides !== "off" ? "ds-seg-active" : "text-muted hover:text-fg",
              )}
            >
              <Grid3x3 className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setLoupeOn((v) => !v);
                setLoupe(null);
              }}
              title="Pixel RGB / Luma Inspector (P)"
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-[6px] transition-colors",
                loupeOn ? "ds-seg-active text-ok" : "text-muted hover:text-fg",
              )}
            >
              <Pipette className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={captureSnapshot}
              title="Save monitor snapshot PNG"
              className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted transition-colors hover:text-fg"
            >
              <Camera className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? "Exit fullscreen (Esc / Shift+F)" : "Fullscreen monitor (Shift+F)"}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted transition-colors hover:text-fg"
            >
              {isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
            </button>
          </div>
        </div>
        )}
      </div>

      {/* A / B Render-Take comparison selector bar (Studio only) */}
      {!simple && hasMultipleSources ? (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-border bg-bg px-2.5 py-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-muted">A</span>
            <select
              aria-label="Compare source A (left)"
              value={props.sourceA}
              onChange={(e) => props.onSourceA(e.target.value)}
              className="h-7 rounded-[6px] border border-border bg-surface px-2 text-xs text-fg"
            >
              {props.sourceOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={props.onSwapSources}
              title="Swap A and B"
              className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"
            >
              <ArrowLeftRight className="size-3.5" />
            </button>
            <span className="text-[11px] font-semibold text-ok">B</span>
            <select
              aria-label="Compare source B (right)"
              value={props.sourceB}
              onChange={(e) => props.onSourceB(e.target.value)}
              className="h-7 rounded-[6px] border border-border bg-surface px-2 text-xs text-fg"
            >
              {props.sourceOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            {props.takes.length > 0 ? (
              <span className="text-[11px] text-subtle">
                {props.takes.length} take{props.takes.length === 1 ? "" : "s"}
              </span>
            ) : null}
            {props.canSaveTake ? (
              <button
                type="button"
                disabled={props.busy}
                onClick={props.onSaveTake}
                title="Snapshot current repair as a Take to compare models via Wipe"
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-surface px-2 text-xs font-medium text-fg hover:bg-surface-2 disabled:opacity-40"
              >
                <BookmarkPlus className="size-3.5 text-ok" />
                Save take
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Strictly aspect-preserving, centered video stage (0 side cropping, fills fullscreen cleanly) */}
      <div
        className={cn(
          "ds-stage-host w-full min-h-0",
          isFullscreen
            ? "flex-1"
            : simple
              ? "min-h-[300px] flex-1"
              : props.focusMode
                ? "h-[min(68vh,740px)]"
                : "h-[min(48vh,470px)]",
        )}
      >
        <div
          ref={stageBoxRef}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerLeave={() => setLoupe(null)}
          onDoubleClick={() => setZoomLevel(zoom === "fit" ? 2 : "fit")}
          className={cn(
            "relative select-none overflow-hidden rounded-[var(--radius-md)] bg-[#0a0b0d] shadow-[var(--shadow-soft)]",
            loupeOn
              ? "cursor-crosshair"
              : props.viewMode === "wipe"
                ? wipeOrient === "vertical"
                  ? "cursor-ew-resize"
                  : "cursor-ns-resize"
                : isZoomed
                  ? "cursor-grab active:cursor-grabbing"
                  : "cursor-default",
          )}
          style={{
            aspectRatio: `${ar}`,
            width: `min(100cqw, calc(100cqh * ${ar}))`,
            height: "auto",
          }}
        >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

        {/* Live Wipe divider (Vertical or Horizontal) */}
        {props.viewMode === "wipe" && hasMultipleSources ? (
          wipeOrient === "vertical" ? (
            <div
              className="pointer-events-none absolute inset-y-0 z-10 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_10px_rgba(0,0,0,0.45)]"
              style={{ left: `${(wipePos * 100).toFixed(2)}%` }}
            >
              <div className="absolute left-1/2 top-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#111214] shadow-[0_2px_10px_rgba(0,0,0,0.3)]">
                <ArrowLeftRight className="size-3.5" />
              </div>
            </div>
          ) : (
            <div
              className="pointer-events-none absolute inset-x-0 z-10 h-[2px] -translate-y-1/2 bg-white shadow-[0_0_10px_rgba(0,0,0,0.45)]"
              style={{ top: `${(wipePos * 100).toFixed(2)}%` }}
            >
              <div className="absolute left-1/2 top-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#111214] shadow-[0_2px_10px_rgba(0,0,0,0.3)]">
                <ArrowUpDown className="size-3.5" />
              </div>
            </div>
          )
        ) : null}

        {/* Corner HUD pills — zero duplicate ORIGINAL + Original badges */}
        <div className="absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1.5">
          {!simple ? (
            <>
              <div className="inline-flex items-center overflow-hidden rounded-[6px] bg-black/75 text-xs text-white tabular-nums backdrop-blur-sm">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onCycleTimecodeFormat();
                  }}
                  title="Click to cycle Frames / SMPTE / Seconds"
                  className="px-2 py-0.5 hover:bg-white/10"
                >
                  {props.playhead != null
                    ? formatTimecode(props.playhead, props.fps, props.timecodeFormat)
                    : "f0"}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onCopyTimecode();
                  }}
                  title="Copy timecode (C)"
                  className="border-l border-white/15 px-1.5 py-0.5 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <Copy className="size-3" />
                </button>
              </div>

              {props.frameOrigin !== "ORIGINAL" ? (
                <span className={cn("pointer-events-none rounded-[6px] px-2 py-0.5 text-[11px] font-medium", originColor)}>
                  {props.frameOrigin.toLowerCase()}
                </span>
              ) : null}
            </>
          ) : null}

          {props.viewMode === "single" || props.viewMode === "blink" ? (
            <span
              className={cn(
                "pointer-events-none rounded-[6px] px-2.5 py-0.5 text-xs font-medium backdrop-blur-sm",
                (props.viewMode === "blink" ? blinkPhase : props.singleSide) === "b" &&
                  hasMultipleSources
                  ? "bg-ok text-white"
                  : "bg-black/72 text-white/90",
              )}
            >
              {props.viewMode === "blink" ? "Blink · " : ""}
              {(props.viewMode === "blink" ? blinkPhase : props.singleSide) === "b" &&
              hasMultipleSources
                ? labelB
                : labelA}
              {props.playSpeed !== 1 ? ` · ${props.playSpeed}×` : ""}
            </span>
          ) : props.viewMode === "diff" ? (
            <span className="pointer-events-none rounded-[6px] bg-black/75 px-2.5 py-0.5 text-xs text-white/90">
              Diff {diffGain}× · {labelA} vs {labelB}
            </span>
          ) : props.viewMode === "onion" ? (
            <span className="pointer-events-none rounded-[6px] bg-black/75 px-2.5 py-0.5 text-xs text-white/90">
              Onion 50% · {labelA} + {labelB}
            </span>
          ) : (
            <span className="pointer-events-none rounded-[6px] bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white/90 backdrop-blur-sm">
              {labelA}
            </span>
          )}
        </div>

        {(props.viewMode === "wipe" || props.viewMode === "sbs") && hasMultipleSources ? (
          <div className="pointer-events-none absolute right-3 top-3 z-10">
            <span className="rounded-[6px] bg-black/72 px-2.5 py-0.5 text-xs font-medium text-[#7fe0ab] backdrop-blur-sm">
              {labelB}
            </span>
          </div>
        ) : null}

        {/* Pixel RGB/Luma Inspector Readout */}
        {loupeOn && loupe ? (
          <div
            className="pointer-events-none absolute z-20 rounded-[var(--radius-sm)] border border-border-strong bg-bg/95 px-2.5 py-2 font-mono text-[10px] text-fg shadow-xl backdrop-blur-sm"
            style={{
              left: Math.min(Math.max(8, loupe.x + 14), (stageBoxRef.current?.clientWidth ?? 400) - 210),
              top: Math.min(Math.max(40, loupe.y + 14), (stageBoxRef.current?.clientHeight ?? 300) - 86),
            }}
          >
            <p className="text-subtle">
              xy ({loupe.px}, {loupe.py})
            </p>
            <p className="mt-0.5 flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 rounded-xs border border-white/25"
                style={{ background: loupe.a.hex }}
              />
              <span className="text-warn">A</span> {loupe.a.r},{loupe.a.g},{loupe.a.b} · Y{" "}
              {loupe.a.luma}
            </p>
            {loupe.b ? (
              <p className="mt-0.5 flex items-center gap-1.5">
                <span
                  className="inline-block size-2.5 rounded-xs border border-white/25"
                  style={{ background: loupe.b.hex }}
                />
                <span className="text-ok">B</span> {loupe.b.r},{loupe.b.g},{loupe.b.b} · Y{" "}
                {loupe.b.luma} (Δ{loupe.b.luma - loupe.a.luma >= 0 ? "+" : ""}
                {loupe.b.luma - loupe.a.luma})
              </p>
            ) : null}
          </div>
        ) : null}

        {props.viewMode === "diff" && diffStats ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-[8px] border border-white/15 bg-black/80 px-3 py-1.5 text-xs text-white/90 shadow-lg backdrop-blur-sm tabular-nums">
              {diffStats.maxDelta === 0 ? (
                <>
                  <span>Identical frame · 0% changed</span>
                  {props.repairedFrames && props.repairedFrames.length > 0 && props.onSeekFrame ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const cur = props.playhead ?? 0;
                        const next =
                          props.repairedFrames!.find((f) => f > cur) ?? props.repairedFrames![0]!;
                        props.onSeekFrame!(next);
                      }}
                      className="rounded-[5px] bg-white px-2 py-0.5 text-[11px] font-medium text-[#111214] transition-opacity hover:opacity-90"
                    >
                      Jump to repaired f
                      {props.repairedFrames.find((f) => f > (props.playhead ?? 0)) ??
                        props.repairedFrames[0]!}
                    </button>
                  ) : null}
                </>
              ) : (
                <span>
                  Diff {diffGain}× ·{" "}
                  <strong className="font-semibold text-[#fbbf24]">
                    {diffStats.changedPct.toFixed(1)}%
                  </strong>{" "}
                  changed · peak Δ{diffStats.maxDelta}
                </span>
              )}
            </div>
          </div>
        ) : null}

        {isZoomed ? (
          <div className="pointer-events-none absolute bottom-2.5 right-2.5 z-10 rounded bg-black/75 px-2 py-0.5 text-[11px] text-white/80">
            {zoom === "1:1" ? "100% 1:1" : `${zoom}×`} ·{" "}
            {props.viewMode === "wipe" ? "Alt-drag pan" : "drag pan"} · dbl-click fit
          </div>
        ) : null}
        </div>
      </div>

      {/* Clean interactive scrubber bar with clickable hitch ticks (Auto mode & Studio Fullscreen) */}
      {(simple || isFullscreen) && props.meta.frameCount > 1 ? (
        <div className="mt-3 shrink-0 space-y-1.5">
          <div className="relative flex h-5 items-center">
            <input
              type="range"
              aria-label="Scrub video timeline"
              min={0}
              max={props.meta.frameCount - 1}
              value={props.playhead ?? 0}
              disabled={props.busy}
              onChange={(e) => props.onSeekFrame?.(Number(e.target.value))}
              className="relative z-10 h-1.5 w-full cursor-pointer"
            />
            {props.markerFrames && props.markerFrames.length > 0 ? (
              <div className="pointer-events-none absolute inset-x-2 top-1/2 z-20 h-4 -translate-y-1/2">
                {props.markerFrames.map((f) => (
                  <button
                    key={f}
                    type="button"
                    disabled={props.busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onSeekFrame?.(f);
                    }}
                    title={`Jump to detected hitch at frame f${f}`}
                    aria-label={`Jump to detected hitch at frame ${f}`}
                    className="pointer-events-auto group absolute top-0 flex h-full w-3 -translate-x-1/2 items-center justify-center focus:outline-none"
                    style={{
                      left: `${(f / Math.max(1, props.meta.frameCount - 1)) * 100}%`,
                    }}
                  >
                    <span className="block h-3.5 w-[3px] rounded-full bg-danger shadow-[0_0_0_1px_var(--ds-surface)] transition-transform group-hover:scale-y-125 group-focus-visible:ring-2 group-focus-visible:ring-fg" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-between text-xs text-subtle tabular-nums">
            <span>
              Frame f{props.playhead ?? 0} / {Math.max(0, props.meta.frameCount - 1)}
            </span>
            {props.markerFrames && props.markerFrames.length > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2 rounded-full bg-danger" aria-hidden="true" />
                {props.markerFrames.length} detected hitch
                {props.markerFrames.length === 1 ? "" : "es"} — click marker to inspect
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Transport + In/Out + Speed + Zoom control bar */}
      {simple ? (
        <div className="mt-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {props.playing ? (
              <Button size="sm" onClick={props.onStop} title="Stop playback (Space)">
                <Square className="size-3.5" />
                Stop
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={props.onPlayAll}
                disabled={props.busy}
                title="Play clip (Space)"
              >
                <Play className="size-3.5" /> Play
              </Button>
            )}

            <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]">
              <button
                type="button"
                onClick={() => props.onStep(-1)}
                disabled={props.busy}
                title="Previous frame (,)"
                className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted hover:text-fg disabled:opacity-40"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => props.onStep(1)}
                disabled={props.busy}
                title="Next frame (.)"
                className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted hover:text-fg disabled:opacity-40"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>

            <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px] text-xs">
              {([0.25, 0.5, 1] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => props.onPlaySpeed(sp)}
                  className={cn(
                    "h-6 rounded-[6px] px-2 font-medium transition-colors",
                    props.playSpeed === sp
                      ? "ds-seg-active"
                      : "text-muted hover:text-fg",
                  )}
                >
                  {sp}×
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-xs text-muted">Loop</span>
            <Switch checked={props.playLoop} onCheckedChange={props.onPlayLoop} ariaLabel="Loop playback" />
          </div>
        </div>
      ) : (
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {props.playing ? (
            <Button size="sm" onClick={props.onStop} title="Stop playback (Space / K)">
              <Square className="size-3.5" />
              Stop
            </Button>
          ) : props.scrub ? (
            <Button
              size="sm"
              onClick={props.onPlaySelection}
              disabled={props.busy}
              title="Play selected In–Out range (Space)"
            >
              <Play className="size-3.5" /> Selection
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={props.onPlayAll}
              disabled={props.busy}
              title="Play entire clip (Space / L)"
            >
              <Play className="size-3.5" /> Play
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={props.onPlayJump}
            disabled={props.busy || props.playing}
            title="Loop around selected mark (J)"
          >
            <Play className="size-3.5" /> Jump
          </Button>
          {props.scrub ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={props.onPlayAll}
              disabled={props.busy || props.playing}
              title="Play entire clip"
            >
              <Play className="size-3.5" /> All
            </Button>
          ) : null}

          <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]">
            <button
              type="button"
              onClick={() => props.onStep(-1)}
              disabled={props.busy}
              title="Step back 1 frame (,)"
              className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted hover:text-fg disabled:opacity-40"
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => props.onStep(1)}
              disabled={props.busy}
              title="Step forward 1 frame (.)"
              className="inline-flex size-6 items-center justify-center rounded-[6px] text-muted hover:text-fg disabled:opacity-40"
            >
              <ChevronRight className="size-3.5" />
            </button>
          </div>

          {/* In / Out quick range markers */}
          <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px] text-[11px]">
            <button
              type="button"
              onClick={props.onSetIn}
              disabled={props.busy}
              title="Set In point at playhead ([)"
              className="h-6 rounded-[6px] px-2 font-medium text-muted hover:bg-surface hover:text-fg"
            >
              In
            </button>
            <button
              type="button"
              onClick={props.onSetOut}
              disabled={props.busy}
              title="Set Out point at playhead (])"
              className="h-6 rounded-[6px] px-2 font-medium text-muted hover:bg-surface hover:text-fg"
            >
              Out
            </button>
          </div>

          {/* Live A / B flip pills */}
          {hasMultipleSources ? (
            <div
              className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px]"
              title="Flip A ↔ B live (B key)"
            >
              <button
                type="button"
                onClick={() => {
                  props.onViewMode("single");
                  props.onSingleSide("a");
                }}
                className={cn(
                  "h-6 rounded-[6px] px-2 text-xs font-medium transition-colors",
                  props.viewMode === "single" && props.singleSide === "a"
                    ? "ds-seg-active"
                    : "text-muted hover:text-fg",
                )}
              >
                A
              </button>
              <button
                type="button"
                onClick={() => {
                  props.onViewMode("single");
                  props.onSingleSide("b");
                }}
                className={cn(
                  "h-6 rounded-[6px] px-2 text-xs font-medium transition-colors",
                  props.viewMode === "single" && props.singleSide === "b"
                    ? "bg-ok text-white"
                    : "text-muted hover:text-fg",
                )}
              >
                B
              </button>
            </div>
          ) : null}

          {/* Playback speed */}
          <div className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px] text-[11px]">
            {([0.1, 0.25, 0.5, 1, 2] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => props.onPlaySpeed(sp)}
                className={cn(
                  "h-6 rounded-[6px] px-1.5 font-medium transition-colors",
                  props.playSpeed === sp
                    ? "ds-seg-active"
                    : "text-muted hover:text-fg",
                )}
              >
                {sp}×
              </button>
            ))}
          </div>

          <div className="ml-1 flex items-center gap-2">
            <span className="text-xs text-muted">Loop</span>
            <Switch checked={props.playLoop} onCheckedChange={props.onPlayLoop} ariaLabel="Loop playback" />
          </div>
        </div>

        {/* Zoom controls + clear scrub */}
        <div className="flex items-center gap-2">
          {props.scrub ? (
            <button
              type="button"
              className="text-xs text-subtle hover:text-fg tabular-nums"
              onClick={props.onClearScrub}
              title="Clear In–Out range (X)"
            >
              Clear f{Math.min(props.scrub.from, props.scrub.to)}–
              {Math.max(props.scrub.from, props.scrub.to)}
            </button>
          ) : null}
          <div
            className="flex h-8 items-center rounded-[9px] border border-border bg-bg p-[3px] text-[11px]"
            title="Monitor zoom (Ctrl/Cmd + wheel, double-click to toggle)"
          >
            <ZoomIn className="mx-1.5 size-3 text-subtle" />
            {(["fit", "1:1", 2, 3, 4] as const).map((z) => (
              <button
                key={String(z)}
                type="button"
                onClick={() => setZoomLevel(z)}
                className={cn(
                  "h-6 rounded-[6px] px-1.5 font-medium transition-colors",
                  zoom === z
                    ? "ds-seg-active"
                    : "text-muted hover:text-fg",
                )}
              >
                {z === "fit" ? "Fit" : z === "1:1" ? "1:1" : `${z}×`}
              </button>
            ))}
          </div>
        </div>
      </div>
      )}
    </div>
  );
});
