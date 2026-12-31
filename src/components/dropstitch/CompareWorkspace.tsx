import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eye,
  Film,
  Flame,
  FlipVertical2,
  Layers,
  LayoutGrid,
  Maximize,
  Minimize,
  Pipette,
  Play,
  Scissors,
  Sparkles,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileOpen } from "@/components/dropstitch/FileOpen";
import { cn } from "@/lib/utils";
import { buildDiffHeatmapPreview } from "@/lib/dropstitch/qa";
import type {
  DiffGain,
  PlaybackSpeed,
  StageViewMode,
  WipeOrientation,
} from "@/lib/dropstitch/types";

export interface CompareClipItem {
  file: File;
  url: string;
  label?: string;
}

interface VideoStats {
  width: number;
  height: number;
  duration: number;
}

interface CompareLoupe {
  x: number;
  y: number;
  a: { r: number; g: number; b: number; luma: number; hex: string };
  b?: { r: number; g: number; b: number; luma: number; hex: string };
}

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0.00s";
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}:${s.toFixed(2).padStart(5, "0")}` : `${s.toFixed(2)}s`;
}

function rgbFromCanvas(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const px = ctx.getImageData(x, y, 1, 1).data;
  const r = px[0] ?? 0;
  const g = px[1] ?? 0;
  const b = px[2] ?? 0;
  const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const hex =
    "#" +
    [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  return { r, g, b, luma, hex };
}

export function CompareWorkspace({
  clipA,
  clipB,
  onSetClipA,
  onSetClipB,
  onSetPair,
  onSwap,
  onClearSlot,
  onSendToRepair,
  repairClipName,
  hasRepairExport,
  onLoadRepairPair,
  onNotify,
}: {
  clipA: CompareClipItem | null;
  clipB: CompareClipItem | null;
  onSetClipA: (file: File) => void;
  onSetClipB: (file: File) => void;
  onSetPair?: (fileA: File, fileB: File) => void;
  onSwap: () => void;
  onClearSlot: (slot: "a" | "b") => void;
  onSendToRepair: (file: File) => void;
  repairClipName: string | null;
  hasRepairExport: boolean;
  onLoadRepairPair: () => void;
  onNotify?: (msg: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const vidARef = useRef<HTMLVideoElement>(null);
  const vidBRef = useRef<HTMLVideoElement>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement>(null);
  const diffScratchARef = useRef<HTMLCanvasElement | null>(null);
  const diffScratchBRef = useRef<HTMLCanvasElement | null>(null);
  const lastDiffTimesRef = useRef<{ a: number; b: number; gain: number }>({
    a: -1,
    b: -1,
    gain: 4,
  });
  const stageRef = useRef<HTMLDivElement>(null);

  const [metaA, setMetaA] = useState<VideoStats | null>(null);
  const [metaB, setMetaB] = useState<VideoStats | null>(null);
  const [viewMode, setViewMode] = useState<StageViewMode>("wipe");
  const [wipeOrient, setWipeOrient] = useState<WipeOrientation>("vertical");
  const [diffGain, setDiffGain] = useState<DiffGain>(4);
  const [diffStats, setDiffStats] = useState<{ changedPct: number; maxDelta: number } | null>(null);
  const [flipSide, setFlipSide] = useState<"a" | "b">("b");
  const [blinkSide, setBlinkSide] = useState<"a" | "b">("b");
  const [wipePos, setWipePos] = useState(0.5);
  const [zoom, setZoom] = useState<1 | 2 | 3 | 4>(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<PlaybackSpeed>(1);
  const [stepFps, setStepFps] = useState<24 | 25 | 30 | 60>(24);
  const [offsetFrames, setOffsetFrames] = useState(0);
  const [syncMode, setSyncMode] = useState<"time" | "progress">("time");
  const [loopIn, setLoopIn] = useState<number | null>(null);
  const [loopOut, setLoopOut] = useState<number | null>(null);
  const [audioTrack, setAudioTrack] = useState<"mute" | "a" | "b">("mute");
  const [loupeOn, setLoupeOn] = useState(false);
  const [loupe, setLoupe] = useState<CompareLoupe | null>(null);
  const [curTime, setCurTime] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFs = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      setIsFullscreen(fsEl === wrapRef.current);
    };
    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("webkitfullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("webkitfullscreenchange", onFs);
    };
  }, []);

  const dragRef = useRef<
    | { kind: "wipe" }
    | { kind: "pan"; sx: number; sy: number; ox: number; oy: number }
    | null
  >(null);

  const hasBoth = Boolean(clipA && clipB);
  const durationA = metaA?.duration ?? 0;
  const durationB = metaB?.duration ?? 0;
  const duration = Math.max(durationA, durationB, 0.01);
  const totalFrames = Math.max(1, Math.round(duration * stepFps));
  const maxFrameIdx = Math.max(0, totalFrames - 1);
  const lastFrameTime = Math.max(
    0,
    Math.min(Math.max(0, duration - 0.001), (maxFrameIdx + 0.05) / stepFps),
  );
  const activeMode: StageViewMode = hasBoth ? viewMode : "single";
  const offsetSec = offsetFrames / stepFps;
  const curTimeRef = useRef(curTime);
  curTimeRef.current = curTime;

  const mapTimeForB = useCallback(
    (tA: number) => {
      if (syncMode === "progress" && durationA > 0.05 && durationB > 0.05) {
        return Math.max(0, Math.min(durationB, (tA / durationA) * durationB + offsetSec));
      }
      return Math.max(0, Math.min(durationB || tA + offsetSec, tA + offsetSec));
    },
    [syncMode, durationA, durationB, offsetSec],
  );

  useEffect(() => {
    setMetaA(null);
    setPlaying(false);
    setCurTime(0);
    setLoopIn(null);
    setLoopOut(null);
  }, [clipA?.url]);

  useEffect(() => {
    setMetaB(null);
    setPlaying(false);
  }, [clipB?.url]);

  // Auto-blink 2.5 Hz when in blink mode
  useEffect(() => {
    if (activeMode !== "blink") return;
    const id = window.setInterval(() => {
      setBlinkSide((s) => (s === "a" ? "b" : "a"));
    }, 400);
    return () => window.clearInterval(id);
  }, [activeMode]);

  const primaryVideo = useCallback(() => {
    if (!clipA && clipB) return vidBRef.current;
    if (clipA && !clipB) return vidARef.current;
    if (activeMode === "single") {
      return flipSide === "b" ? vidBRef.current : vidARef.current;
    }
    return vidARef.current ?? vidBRef.current;
  }, [clipA, clipB, activeMode, flipSide]);

  const renderDiffNow = useCallback(
    (force = false) => {
      const canvas = diffCanvasRef.current;
      const va = vidARef.current;
      const vb = vidBRef.current;
      if (!canvas || !va || !vb || va.readyState < 2 || vb.readyState < 2) return;
      if (
        !force &&
        Math.abs(va.currentTime - lastDiffTimesRef.current.a) < 1e-4 &&
        Math.abs(vb.currentTime - lastDiffTimesRef.current.b) < 1e-4 &&
        lastDiffTimesRef.current.gain === diffGain
      ) {
        return;
      }
      lastDiffTimesRef.current = { a: va.currentTime, b: vb.currentTime, gain: diffGain };

      const w = Math.min(960, va.videoWidth || 640);
      const h = Math.max(
        1,
        Math.round((w * (va.videoHeight || 360)) / Math.max(1, va.videoWidth || 640)),
      );
      let ca = diffScratchARef.current;
      if (!ca) {
        ca = document.createElement("canvas");
        diffScratchARef.current = ca;
      }
      if (ca.width !== w || ca.height !== h) {
        ca.width = w;
        ca.height = h;
      }
      const ctxA = ca.getContext("2d", { willReadFrequently: true })!;
      ctxA.drawImage(va, 0, 0, w, h);
      const imgA = ctxA.getImageData(0, 0, w, h);

      let cb = diffScratchBRef.current;
      if (!cb) {
        cb = document.createElement("canvas");
        diffScratchBRef.current = cb;
      }
      if (cb.width !== w || cb.height !== h) {
        cb.width = w;
        cb.height = h;
      }
      const ctxB = cb.getContext("2d", { willReadFrequently: true })!;
      ctxB.drawImage(vb, 0, 0, w, h);
      const imgB = ctxB.getImageData(0, 0, w, h);

      const diff = buildDiffHeatmapPreview(imgA, imgB, diffGain, 960);
      if (canvas.width !== diff.image.width || canvas.height !== diff.image.height) {
        canvas.width = diff.image.width;
        canvas.height = diff.image.height;
      }
      canvas.getContext("2d")!.putImageData(diff.image, 0, 0);
      setDiffStats((prev) =>
        prev &&
        prev.maxDelta === diff.maxDelta &&
        Math.abs(prev.changedPct - diff.changedPct) < 0.05
          ? prev
          : { changedPct: diff.changedPct, maxDelta: diff.maxDelta },
      );
    },
    [diffGain],
  );

  const syncPlayState = useCallback(
    (nextPlaying: boolean, nextTime?: number) => {
      const va = vidARef.current;
      const vb = vidBRef.current;
      const baseT = nextTime ?? (primaryVideo()?.currentTime ?? curTimeRef.current);

      const wantA = Boolean(clipA) && (activeMode !== "single" || flipSide === "a" || !clipB);
      const wantB = Boolean(clipB) && (activeMode !== "single" || flipSide === "b" || !clipA);
      const rateB =
        syncMode === "progress" && durationA > 0.05 && durationB > 0.05
          ? rate * (durationB / durationA)
          : rate;

      if (va) {
        va.playbackRate = Math.max(0.0625, Math.min(16, rate));
        va.muted = !(audioTrack === "a" && wantA);
        if (nextTime !== undefined || (nextPlaying && wantA && Math.abs(va.currentTime - baseT) > 0.06)) {
          try {
            va.currentTime = Math.max(0, Math.min(baseT, durationA || baseT));
          } catch {
            /* ignore */
          }
        }
        if (nextPlaying && wantA) void va.play().catch(() => {});
        else va.pause();
      }

      if (vb) {
        vb.playbackRate = Math.max(0.0625, Math.min(16, rateB));
        vb.muted = !(audioTrack === "b" && wantB);
        const targetB = mapTimeForB(baseT);
        if (
          nextTime !== undefined ||
          (nextPlaying && wantB && Math.abs(vb.currentTime - targetB) > 0.06)
        ) {
          try {
            vb.currentTime = targetB;
          } catch {
            /* ignore */
          }
        }
        if (nextPlaying && wantB) void vb.play().catch(() => {});
        else vb.pause();
      }
    },
    [
      clipA,
      clipB,
      activeMode,
      flipSide,
      rate,
      audioTrack,
      syncMode,
      durationA,
      durationB,
      mapTimeForB,
      primaryVideo,
    ],
  );

  useEffect(() => {
    syncPlayState(playing, curTimeRef.current);
    if (activeMode === "diff" && hasBoth) {
      window.setTimeout(() => renderDiffNow(true), 60);
    }
  }, [
    playing,
    activeMode,
    flipSide,
    rate,
    audioTrack,
    offsetFrames,
    syncMode,
    diffGain,
    hasBoth,
    syncPlayState,
    renderDiffNow,
  ]);

  // rAF clock + In/Out loop enforcement + gentle 400ms drift lock
  useEffect(() => {
    let rafId = 0;
    let lastSync = 0;
    const tick = (now: number) => {
      const p = primaryVideo();
      if (p) {
        let t = p.currentTime || 0;
        if (playing && loopIn != null && loopOut != null && loopOut > loopIn + 0.05 && t >= loopOut) {
          t = loopIn;
          syncPlayState(true, loopIn);
        }
        setCurTime(t);
      }
      if (activeMode === "diff" && hasBoth) {
        renderDiffNow();
      }
      if (playing && hasBoth && activeMode !== "single" && now - lastSync > 400) {
        lastSync = now;
        const va = vidARef.current;
        const vb = vidBRef.current;
        if (va && vb) {
          const desiredB = mapTimeForB(va.currentTime);
          if (Math.abs(vb.currentTime - desiredB) > 0.09) {
            try {
              vb.currentTime = desiredB;
            } catch {
              /* ignore */
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    playing,
    hasBoth,
    activeMode,
    loopIn,
    loopOut,
    mapTimeForB,
    primaryVideo,
    renderDiffNow,
    syncPlayState,
  ]);

  const seekBoth = useCallback(
    (t: number) => {
      const clamped = Math.max(0, Math.min(t, duration));
      setCurTime(clamped);
      syncPlayState(playing, clamped);
      if (activeMode === "diff") {
        window.setTimeout(() => renderDiffNow(true), 80);
      }
    },
    [duration, playing, syncPlayState, activeMode, renderDiffNow],
  );

  const stepFrame = useCallback(
    (delta: number) => {
      setPlaying(false);
      const curF = Math.min(
        maxFrameIdx,
        Math.max(0, Math.floor(curTimeRef.current * stepFps + 0.02)),
      );
      const nextF = Math.min(maxFrameIdx, Math.max(0, curF + delta));
      const nextT = Math.max(
        0,
        Math.min((nextF + 0.05) / stepFps, Math.max(0, duration - 0.001)),
      );
      setCurTime(nextT);
      syncPlayState(false, nextT);
      if (activeMode === "diff") {
        window.setTimeout(() => renderDiffNow(true), 90);
      }
    },
    [maxFrameIdx, stepFps, duration, syncPlayState, activeMode, renderDiffNow],
  );

  const captureSnapshot = useCallback(() => {
    const va = vidARef.current;
    const vb = vidBRef.current;
    const refVid = va?.readyState && va.readyState >= 2 ? va : vb;
    if (!refVid || refVid.readyState < 2) return;
    const w = refVid.videoWidth || 1280;
    const h = refVid.videoHeight || 720;
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = "#090a0c";
    ctx.fillRect(0, 0, w, h);

    if (activeMode === "diff" && diffCanvasRef.current) {
      ctx.drawImage(diffCanvasRef.current, 0, 0, w, h);
    } else if (activeMode === "wipe" && va && vb && hasBoth) {
      if (wipeOrient === "vertical") {
        const cut = Math.round(w * wipePos);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, cut, h);
        ctx.clip();
        ctx.drawImage(va, 0, 0, w, h);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(cut, 0, w - cut, h);
        ctx.clip();
        ctx.drawImage(vb, 0, 0, w, h);
        ctx.restore();
        ctx.fillStyle = "#ecece6";
        ctx.fillRect(cut - 1, 0, 2, h);
      } else {
        const cut = Math.round(h * wipePos);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, cut);
        ctx.clip();
        ctx.drawImage(va, 0, 0, w, h);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, cut, w, h - cut);
        ctx.clip();
        ctx.drawImage(vb, 0, 0, w, h);
        ctx.restore();
        ctx.fillStyle = "#ecece6";
        ctx.fillRect(0, cut - 1, w, 2);
      }
    } else if (activeMode === "sbs" && va && vb && hasBoth) {
      const half = Math.floor(w / 2);
      ctx.drawImage(va, 0, 0, half - 2, h);
      ctx.drawImage(vb, half + 2, 0, half - 2, h);
    } else if (activeMode === "onion" && va && vb && hasBoth) {
      ctx.drawImage(va, 0, 0, w, h);
      ctx.globalAlpha = 0.5;
      ctx.drawImage(vb, 0, 0, w, h);
      ctx.globalAlpha = 1;
    } else {
      const active =
        activeMode === "blink"
          ? blinkSide === "b"
            ? vb ?? va
            : va ?? vb
          : flipSide === "b"
            ? vb ?? va
            : va ?? vb;
      if (active) ctx.drawImage(active, 0, 0, w, h);
    }

    out.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const name = `compare-f${Math.round(curTimeRef.current * stepFps)}-${activeMode}.png`;
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
      onNotify?.(`Saved snapshot ${name}`);
    }, "image/png");
  }, [activeMode, hasBoth, wipeOrient, wipePos, flipSide, blinkSide, stepFps, onNotify]);

  const toggleFullscreen = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  }, []);

  // Hotkeys inside Compare workspace
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (tag === "INPUT" && (el as HTMLInputElement).type !== "range")
      ) {
        return;
      }
      if (!clipA && !clipB) return;

      const k = e.key.toLowerCase();
      if (e.code === "Space" || k === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (k === "k") {
        e.preventDefault();
        setPlaying(false);
      } else if (k === "l") {
        e.preventDefault();
        if (playing) setRate((r) => (r === 1 ? 2 : 1));
        else setPlaying(true);
      } else if (k === "j") {
        e.preventDefault();
        stepFrame(-5);
      } else if (k === "b" && hasBoth) {
        e.preventDefault();
        setViewMode("single");
        setFlipSide((s) => (s === "b" ? "a" : "b"));
      } else if (k === "w" && hasBoth) {
        e.preventDefault();
        setViewMode("wipe");
      } else if (k === "v" && activeMode === "wipe") {
        e.preventDefault();
        setWipeOrient((o) => (o === "vertical" ? "horizontal" : "vertical"));
      } else if (k === "s" && hasBoth) {
        e.preventDefault();
        setViewMode("sbs");
      } else if (k === "o" && hasBoth) {
        e.preventDefault();
        setViewMode("onion");
      } else if (k === "d" && hasBoth) {
        e.preventDefault();
        setViewMode("diff");
      } else if (k === "f" && e.shiftKey) {
        e.preventDefault();
        toggleFullscreen();
      } else if (k === "f") {
        e.preventDefault();
        setViewMode("single");
      } else if (k === "p") {
        e.preventDefault();
        setLoupeOn((v) => !v);
        setLoupe(null);
      } else if (e.key === "[") {
        e.preventDefault();
        setLoopIn(curTimeRef.current);
      } else if (e.key === "]") {
        e.preventDefault();
        setLoopOut(curTimeRef.current);
      } else if (k === "x") {
        e.preventDefault();
        setLoopIn(null);
        setLoopOut(null);
      } else if (e.key === "Home") {
        e.preventDefault();
        seekBoth(0);
      } else if (e.key === "End") {
        e.preventDefault();
        seekBoth(lastFrameTime);
      } else if (k === "," || e.key === "ArrowLeft") {
        e.preventDefault();
        stepFrame(e.shiftKey ? -5 : -1);
      } else if (k === "." || e.key === "ArrowRight") {
        e.preventDefault();
        stepFrame(e.shiftKey ? 5 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clipA, clipB, hasBoth, playing, activeMode, lastFrameTime, stepFrame, seekBoth, toggleFullscreen]);

  const sampleLoupeAt = (clientX: number, clientY: number) => {
    if (!loupeOn || playing) return;
    const stage = stageRef.current;
    const va = vidARef.current;
    const vb = vidBRef.current;
    const refVid = va?.readyState && va.readyState >= 2 ? va : vb;
    if (!stage || !refVid || refVid.readyState < 2) return;
    const r = stage.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const fx = Math.max(0, Math.min(0.999, x / Math.max(1, r.width)));
    const fy = Math.max(0, Math.min(0.999, y / Math.max(1, r.height)));

    const sw = 320;
    const sh = Math.max(1, Math.round((sw * (refVid.videoHeight || 180)) / Math.max(1, refVid.videoWidth || 320)));
    const px = Math.floor(fx * sw);
    const py = Math.floor(fy * sh);

    let ca = diffScratchARef.current;
    if (!ca) {
      ca = document.createElement("canvas");
      diffScratchARef.current = ca;
    }
    if (ca.width !== sw || ca.height !== sh) {
      ca.width = sw;
      ca.height = sh;
    }
    const ctxA = ca.getContext("2d", { willReadFrequently: true })!;
    ctxA.drawImage(va && va.readyState >= 2 ? va : refVid, 0, 0, sw, sh);
    const sampleA = rgbFromCanvas(ctxA, px, py);

    let sampleB: CompareLoupe["b"];
    if (vb && vb.readyState >= 2) {
      let cb = diffScratchBRef.current;
      if (!cb) {
        cb = document.createElement("canvas");
        diffScratchBRef.current = cb;
      }
      if (cb.width !== sw || cb.height !== sh) {
        cb.width = sw;
        cb.height = sh;
      }
      const ctxB = cb.getContext("2d", { willReadFrequently: true })!;
      ctxB.drawImage(vb, 0, 0, sw, sh);
      sampleB = rgbFromCanvas(ctxB, px, py);
    }

    setLoupe({ x, y, a: sampleA, b: sampleB });
  };

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    if (activeMode === "wipe" && !e.altKey) {
      dragRef.current = { kind: "wipe" };
      const r = el.getBoundingClientRect();
      const frac =
        wipeOrient === "vertical"
          ? (e.clientX - r.left) / Math.max(1, r.width)
          : (e.clientY - r.top) / Math.max(1, r.height);
      setWipePos(Math.max(0.02, Math.min(0.98, frac)));
    } else if (zoom > 1) {
      dragRef.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
    }
  };

  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    sampleLoupeAt(e.clientX, e.clientY);
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "wipe") {
      const el = stageRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const frac =
        wipeOrient === "vertical"
          ? (e.clientX - r.left) / Math.max(1, r.width)
          : (e.clientY - r.top) / Math.max(1, r.height);
      setWipePos(Math.max(0.02, Math.min(0.98, frac)));
    } else {
      setPan({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
    }
  };

  const onStagePointerUp = () => {
    dragRef.current = null;
  };

  const setZoomLevel = (z: 1 | 2 | 3 | 4) => {
    setZoom(z);
    if (z === 1) setPan({ x: 0, y: 0 });
  };

  const aspectW = metaA?.width || metaB?.width || 16;
  const aspectH = metaA?.height || metaB?.height || 9;
  const videoTransform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;

  const mismatchNotes: string[] = [];
  if (metaA && metaB) {
    if (metaA.width !== metaB.width || metaA.height !== metaB.height) {
      mismatchNotes.push(`${metaA.width}×${metaA.height} vs ${metaB.width}×${metaB.height}`);
    }
    const durDiff = metaB.duration - metaA.duration;
    if (Math.abs(durDiff) > 0.08) {
      mismatchNotes.push(`Δ${durDiff > 0 ? "+" : ""}${durDiff.toFixed(2)}s`);
    }
  }

  const effectiveSingleSide = activeMode === "blink" ? blinkSide : flipSide;

  return (
    <div
      ref={wrapRef}
      className={cn(
        "ds-fs-wrap flex flex-1 flex-col gap-3.5 bg-bg",
        isFullscreen && "h-screen w-screen p-4 sm:p-5",
      )}
    >
      {/* Slot Cards: show once at least one clip is loaded, hide in fullscreen so video fills viewport */}
      {(clipA || clipB) && !isFullscreen ? (
      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] md:items-stretch">
        {(
          [
            {
              slot: "a" as const,
              tag: "A · Before / Left",
              accent: "text-warn",
              clip: clipA,
              meta: metaA,
              onSet: onSetClipA,
            },
            {
              slot: "b" as const,
              tag: "B · After / Right",
              accent: "text-ok",
              clip: clipB,
              meta: metaB,
              onSet: onSetClipB,
            },
          ] as const
        ).map((item, idx) => (
          <Fragment key={item.slot}>
            {idx === 1 ? (
              <div className="flex items-center justify-center">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!clipA && !clipB}
                  onClick={onSwap}
                  title="Swap Slot A and Slot B"
                >
                  <ArrowLeftRight className="size-3.5" />
                </Button>
              </div>
            ) : null}
            <div
              key={item.slot}
              data-drop-slot={item.slot}
              className={cn(
                "flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border px-3.5 py-2.5 transition-colors",
                item.clip
                  ? "border-border bg-surface"
                  : "border-dashed border-border-strong bg-surface/70",
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={cn("font-mono text-[11px] font-medium", item.accent)}>
                    {item.tag}
                  </span>
                  {item.clip ? (
                    <span className="truncate text-xs font-medium text-fg">
                      {item.clip.label || item.clip.file.name}
                    </span>
                  ) : (
                    <span className="text-xs text-subtle">Drop video here or choose file</span>
                  )}
                </div>
                {item.clip ? (
                  <p className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                    {item.meta
                      ? `${item.meta.width}×${item.meta.height} · ${formatSec(item.meta.duration)} · `
                      : ""}
                    {formatBytes(item.clip.file.size)}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {item.clip ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onSendToRepair(item.clip!.file)}
                    title="Open this clip in Repair workspace"
                  >
                    <Scissors className="size-3.5" />
                    Repair
                  </Button>
                ) : null}
                <FileOpen
                  onFile={item.onSet}
                  onFiles={(files) => {
                    if (files.length >= 2 && onSetPair) onSetPair(files[0]!, files[1]!);
                  }}
                  multiple
                  label={item.clip ? "Replace" : `Load ${item.slot.toUpperCase()}`}
                  variant="secondary"
                />
                {item.clip ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onClearSlot(item.slot)}
                    aria-label={`Clear slot ${item.slot.toUpperCase()}`}
                  >
                    <X className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            </div>
          </Fragment>
        ))}
      </div>
      ) : null}

      {/* Mismatch warning or quick Repair pair shortcut */}
      {mismatchNotes.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-warn/35 bg-surface px-3.5 py-2 font-mono text-[11px] text-warn">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="size-3.5" />
            Clips differ: {mismatchNotes.join(" · ")}
          </span>
          {Math.abs(durationB - durationA) > 0.08 ? (
            <button
              type="button"
              onClick={() => setSyncMode((m) => (m === "time" ? "progress" : "time"))}
              className="rounded border border-warn/40 px-2 py-0.5 text-[10px] hover:bg-warn/15"
            >
              {syncMode === "time" ? "Switch to Progress Sync (0–100%)" : "Using Progress Sync ✓"}
            </button>
          ) : null}
        </div>
      ) : null}

      {repairClipName &&
      hasRepairExport &&
      !(
        clipA &&
        clipB &&
        (clipA.label ?? clipA.file.name).startsWith(repairClipName) &&
        (clipB.label ?? clipB.file.name).includes("(Repaired)")
      ) ? (
        <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-ok/30 bg-surface px-3.5 py-2 text-xs">
          <span className="text-muted">
            Encoded repair output is ready for <strong className="text-fg">{repairClipName}</strong>.
          </span>
          <Button type="button" size="sm" variant="secondary" onClick={onLoadRepairPair}>
            Load Repair Before / After
          </Button>
        </div>
      ) : null}

      {/* Main Comparison Stage */}
      {!clipA && !clipB ? (
        <div className="flex flex-1 min-h-[calc(100dvh-140px)] flex-col items-center justify-center rounded-[var(--radius-xl)] border border-dashed border-border-strong bg-surface p-8 text-center sm:p-12">
          <div className="flex items-center gap-3 text-subtle">
            <Film className="size-6" />
            <Columns2 className="size-7 text-fg" />
            <Upload className="size-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-[-0.02em] text-fg">
            Drop two renders anywhere to compare with a live wipe
          </h1>
          <p className="mt-2 max-w-lg text-[13.5px] leading-relaxed text-muted">
            Plays locally straight from disk via hardware video decoding — zero re-encoding, zero
            uploads. Supports H/V Wipe, Onion Skin, Auto-Blink, 1-decoder Flip, Side-by-Side, Diff
            gain, In/Out loop, zoom, and ±30f alignment offset.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <FileOpen
              onFile={onSetClipA}
              onFiles={(files) => {
                if (files.length >= 2 && onSetPair) onSetPair(files[0]!, files[1]!);
              }}
              multiple
              size="lg"
              label="Load A (or select 2)"
              variant="default"
            />
            <FileOpen onFile={onSetClipB} size="lg" label="Load B (After)" variant="secondary" />
          </div>
          <p className="mt-4 text-xs text-subtle">
            Supports MP4, HEVC, ProRes (.mov), and WebM · Drop 2 videos at once to pair immediately
          </p>
        </div>
      ) : (
        <div
          className={cn(
            "overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface p-3.5 sm:p-4",
            isFullscreen && "flex flex-1 min-h-0 flex-col",
          )}
        >
          {/* Top toolbar */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5">
                {(
                  [
                    ["wipe", "Wipe", Columns2, "Split screen wipe (W)"],
                    ["single", "Flip", Eye, "1-decoder Flip — zero stutter (F / B)"],
                    ["sbs", "Side", LayoutGrid, "Side-by-side (S)"],
                    ["onion", "Onion", Layers, "50% overlay blend (O)"],
                    ["blink", "Blink", Sparkles, "Auto-blink A↔B (2.5 Hz)"],
                    ["diff", "Diff", Flame, "Amplified pixel residual (D)"],
                  ] as const
                ).map(([id, label, Icon, tip]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={id !== "single" && !hasBoth}
                    onClick={() => setViewMode(id)}
                    title={tip}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[11px] font-medium transition-colors",
                      activeMode === id
                        ? "ds-seg-active"
                        : "text-muted hover:text-fg disabled:opacity-45",
                    )}
                  >
                    <Icon className="size-3" />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                ))}
              </div>

              {activeMode === "wipe" && hasBoth ? (
                <button
                  type="button"
                  onClick={() =>
                    setWipeOrient((o) => (o === "vertical" ? "horizontal" : "vertical"))
                  }
                  title="Toggle Vertical / Horizontal wipe (V)"
                  className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 font-mono text-[10px] text-muted hover:text-fg"
                >
                  <FlipVertical2 className="size-3" />
                  {wipeOrient === "vertical" ? "V" : "H"}
                </button>
              ) : null}

              {activeMode === "diff" && hasBoth ? (
                <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5 font-mono text-[10px]">
                  {([2, 4, 8, 16] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setDiffGain(g)}
                      className={cn(
                        "rounded px-1.5 py-0.5",
                        diffGain === g ? "bg-surface-2 text-warn" : "text-muted hover:text-fg",
                      )}
                    >
                      {g}×
                    </button>
                  ))}
                </div>
              ) : null}

              {activeMode === "single" && hasBoth ? (
                <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5">
                  <button
                    type="button"
                    onClick={() => setFlipSide("a")}
                    className={cn(
                      "rounded-[6px] px-2 py-1 text-xs font-medium",
                      flipSide === "a" ? "bg-surface-2 text-warn" : "text-muted hover:text-fg",
                    )}
                  >
                    A
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipSide("b")}
                    className={cn(
                      "rounded-[6px] px-2 py-1 text-xs font-medium",
                      flipSide === "b" ? "bg-ok text-black" : "text-muted hover:text-fg",
                    )}
                  >
                    B
                  </button>
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hasBoth ? (
                <>
                  <button
                    type="button"
                    onClick={() => setSyncMode((m) => (m === "time" ? "progress" : "time"))}
                    title="Sync by absolute seconds vs normalized 0–100% progress (for retimed clips)"
                    className={cn(
                      "h-7 rounded-[var(--radius-sm)] border px-2 font-mono text-[10px]",
                      syncMode === "progress"
                        ? "border-ok/40 bg-ok/15 text-ok"
                        : "border-border bg-bg text-muted hover:text-fg",
                    )}
                  >
                    {syncMode === "time" ? "Sync: Time" : "Sync: %"}
                  </button>

                  <div
                    className="flex items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 py-1 font-mono text-[10px]"
                    title="Shift Slot B timing by frames to align handles"
                  >
                    <span className="text-subtle">B</span>
                    <button
                      type="button"
                      onClick={() => setOffsetFrames((o) => Math.max(-30, o - 1))}
                      className="rounded px-1 text-muted hover:bg-surface-2 hover:text-fg"
                    >
                      −
                    </button>
                    <span className="min-w-[2.4rem] text-center text-fg tabular-nums">
                      {offsetFrames > 0 ? `+${offsetFrames}f` : `${offsetFrames}f`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOffsetFrames((o) => Math.min(30, o + 1))}
                      className="rounded px-1 text-muted hover:bg-surface-2 hover:text-fg"
                    >
                      +
                    </button>
                  </div>
                </>
              ) : null}

              <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5 font-mono text-[10px]">
                <ZoomIn className="mx-1 size-3 text-subtle" />
                {([1, 2, 3, 4] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoomLevel(z)}
                    className={cn(
                      "rounded-[5px] px-1.5 py-0.5",
                      zoom === z ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                    )}
                  >
                    {z}×
                  </button>
                ))}
              </div>

              <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setLoupeOn((v) => !v);
                    setLoupe(null);
                  }}
                  title="Pixel RGB / Luma Inspector when paused (P)"
                  className={cn(
                    "rounded-[5px] p-1",
                    loupeOn ? "bg-surface-2 text-ok" : "text-muted hover:text-fg",
                  )}
                >
                  <Pipette className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={captureSnapshot}
                  title="Save current compare view as PNG"
                  className="rounded-[5px] p-1 text-muted hover:text-fg"
                >
                  <Camera className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? "Exit fullscreen (Esc / Shift+F)" : "Fullscreen (Shift+F)"}
                  aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                  className="rounded-[5px] p-1 text-muted hover:text-fg"
                >
                  {isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {/* Viewport */}
          <div
            ref={stageRef}
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onPointerLeave={() => setLoupe(null)}
            onDoubleClick={() => setZoomLevel(zoom === 1 ? 2 : 1)}
            className={cn(
              "relative w-full select-none overflow-hidden rounded-[var(--radius-sm)] border border-border bg-[#0a0b0d]",
              isFullscreen && "flex-1 min-h-0",
              activeMode === "sbs" && "grid grid-cols-2 gap-1.5 border-0 bg-transparent",
              loupeOn
                ? "cursor-crosshair"
                : activeMode === "wipe"
                  ? wipeOrient === "vertical"
                    ? "cursor-ew-resize"
                    : "cursor-ns-resize"
                  : zoom > 1
                    ? "cursor-grab active:cursor-grabbing"
                    : "cursor-default",
            )}
            style={
              isFullscreen
                ? undefined
                : activeMode === "sbs"
                  ? { height: "min(56vh, 560px)" }
                  : {
                      aspectRatio: `${aspectW} / ${aspectH}`,
                      maxHeight: "min(58vh, 580px)",
                    }
            }
          >
            {/* Slot A Video */}
            <div
              className={cn(
                activeMode === "sbs"
                  ? "relative h-full overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg"
                  : "absolute inset-0 overflow-hidden",
                (activeMode === "diff" ||
                  ((activeMode === "single" || activeMode === "blink") &&
                    hasBoth &&
                    effectiveSingleSide === "b") ||
                  !clipA) &&
                  "pointer-events-none opacity-0",
              )}
            >
              {clipA ? (
                <video
                  ref={vidARef}
                  src={clipA.url}
                  playsInline
                  preload="auto"
                  loop
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setMetaA({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
                  }}
                  onSeeked={() => {
                    if (activeMode === "diff" && hasBoth) renderDiffNow(true);
                  }}
                  style={{ transform: videoTransform }}
                  className="h-full w-full object-contain"
                />
              ) : null}
              <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-[6px] bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white/90 backdrop-blur-sm">
                {activeMode === "wipe" ? (wipeOrient === "vertical" ? "◀ " : "▲ ") : ""}
                {activeMode === "blink" ? "Blink · " : ""}A ·{" "}
                {clipA?.label || clipA?.file.name || "Empty"}
              </span>
            </div>

            {/* Slot B Video */}
            <div
              className={cn(
                activeMode === "sbs"
                  ? "relative h-full overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg"
                  : "absolute inset-0 overflow-hidden",
                (activeMode === "diff" ||
                  ((activeMode === "single" || activeMode === "blink") &&
                    hasBoth &&
                    effectiveSingleSide === "a") ||
                  !clipB) &&
                  "pointer-events-none opacity-0",
              )}
              style={
                activeMode === "wipe"
                  ? wipeOrient === "vertical"
                    ? { clipPath: `inset(0 0 0 ${(wipePos * 100).toFixed(2)}%)` }
                    : { clipPath: `inset(${(wipePos * 100).toFixed(2)}% 0 0 0)` }
                  : activeMode === "onion"
                    ? { opacity: 0.5 }
                    : undefined
              }
            >
              {clipB ? (
                <video
                  ref={vidBRef}
                  src={clipB.url}
                  playsInline
                  preload="auto"
                  loop
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setMetaB({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
                  }}
                  onSeeked={() => {
                    if (activeMode === "diff" && hasBoth) renderDiffNow(true);
                  }}
                  style={{ transform: videoTransform }}
                  className="h-full w-full object-contain"
                />
              ) : null}
              <span
                className={cn(
                  "pointer-events-none absolute top-2.5 rounded-[6px] bg-black/75 px-2 py-0.5 text-[11px] font-medium text-[#7fe0ab] backdrop-blur-sm",
                  activeMode === "wipe" ? "right-2.5" : "left-2.5",
                )}
              >
                {activeMode === "blink" ? "Blink · " : ""}
                {activeMode === "onion" ? "Onion 50% · " : ""}B ·{" "}
                {clipB?.label || clipB?.file.name || "Empty"}
                {activeMode === "wipe" ? (wipeOrient === "vertical" ? " ▶" : " ▼") : ""}
              </span>
            </div>

            {/* Diff Canvas */}
            {activeMode === "diff" && hasBoth ? (
              <div className="absolute inset-0 flex items-center justify-center overflow-hidden bg-[#0a0b0d]">
                <canvas
                  ref={diffCanvasRef}
                  style={{ transform: videoTransform }}
                  className="max-h-full max-w-full object-contain"
                />
                <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-[6px] bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white/90 tabular-nums backdrop-blur-sm">
                  {diffStats
                    ? diffStats.maxDelta === 0
                      ? `Diff ${diffGain}× · Identical frame (0% changed)`
                      : `Diff ${diffGain}× · ${diffStats.changedPct.toFixed(1)}% changed · peak Δ${diffStats.maxDelta}`
                    : `Diff ${diffGain}× (A vs B)`}
                </span>
              </div>
            ) : null}

            {/* Wipe divider */}
            {activeMode === "wipe" && hasBoth ? (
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

            {/* Pixel Loupe Inspector */}
            {loupeOn && loupe && !playing ? (
              <div
                className="pointer-events-none absolute z-20 rounded-[var(--radius-sm)] border border-border-strong bg-bg/95 px-2.5 py-2 font-mono text-[10px] text-fg shadow-xl"
                style={{
                  left: Math.min(Math.max(8, loupe.x + 14), (stageRef.current?.clientWidth ?? 400) - 210),
                  top: Math.min(Math.max(40, loupe.y + 14), (stageRef.current?.clientHeight ?? 300) - 86),
                }}
              >
                <p className="flex items-center gap-1.5">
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
          </div>

          {/* Scrubber & transport */}
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" onClick={() => setPlaying((p) => !p)}>
              {playing ? <Square className="size-3.5" /> : <Play className="size-3.5" />}
              {playing ? "Pause" : "Play"}
            </Button>
            <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5">
              <button
                type="button"
                onClick={() => stepFrame(-1)}
                title="Back 1 frame (,)"
                className="rounded px-1.5 py-1 text-muted hover:text-fg"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepFrame(1)}
                title="Forward 1 frame (.)"
                className="rounded px-1.5 py-1 text-muted hover:text-fg"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
            <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setLoopIn(curTime)}
                title="Set loop In ([)"
                className={cn(
                  "rounded px-1.5 py-1",
                  loopIn != null ? "text-ok" : "text-muted hover:text-fg",
                )}
              >
                In
              </button>
              <button
                type="button"
                onClick={() => setLoopOut(curTime)}
                title="Set loop Out (])"
                className={cn(
                  "rounded px-1.5 py-1",
                  loopOut != null ? "text-ok" : "text-muted hover:text-fg",
                )}
              >
                Out
              </button>
              {loopIn != null || loopOut != null ? (
                <button
                  type="button"
                  onClick={() => {
                    setLoopIn(null);
                    setLoopOut(null);
                  }}
                  title="Clear loop (X)"
                  className="rounded px-1 py-1 text-subtle hover:text-fg"
                >
                  ×
                </button>
              ) : null}
            </div>
            <input
              type="range"
              min={0}
              max={duration}
              step={1 / stepFps}
              value={Math.min(curTime, duration)}
              aria-label="Compare timeline scrub"
              onChange={(e) => seekBoth(Number(e.target.value))}
              className="flex-1 accent-accent"
            />
            <span className="min-w-[10rem] text-right font-mono text-xs text-fg tabular-nums">
              f{Math.min(maxFrameIdx, Math.max(0, Math.floor(curTime * stepFps + 0.02)))} ·{" "}
              {formatSec(curTime)} / {formatSec(duration)}
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-bg p-0.5 font-mono text-[10px]">
                {([0.1, 0.25, 0.5, 1, 2] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRate(r)}
                    className={cn(
                      "rounded-[5px] px-1.5 py-0.5",
                      rate === r ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                    )}
                  >
                    {r}×
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-1.5 font-mono text-[11px] text-muted">
                Step
                <select
                  value={stepFps}
                  onChange={(e) => setStepFps(Number(e.target.value) as 24 | 25 | 30 | 60)}
                  className="h-7 rounded-[6px] border border-border bg-bg px-1.5 font-mono text-[11px] text-fg"
                >
                  <option value={24}>24 fps</option>
                  <option value={25}>25 fps</option>
                  <option value={30}>30 fps</option>
                  <option value={60}>60 fps</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() =>
                  setAudioTrack((t) => (t === "mute" ? "b" : t === "b" ? "a" : "mute"))
                }
                className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg px-2 font-mono text-[11px] text-muted hover:text-fg"
              >
                {audioTrack === "mute" ? (
                  <>
                    <VolumeX className="size-3.5" /> Muted
                  </>
                ) : (
                  <>
                    <Volume2 className="size-3.5 text-ok" /> Audio {audioTrack.toUpperCase()}
                  </>
                )}
              </button>

              {loopIn != null && loopOut != null ? (
                <span className="font-mono text-[10px] text-ok">
                  Loop {formatSec(loopIn)}–{formatSec(loopOut)}
                </span>
              ) : null}
            </div>

            <p className="font-mono text-[10px] text-subtle">
              Space/J/K/L · B flip · W/V wipe · O onion · S side · D diff · P loupe · [/] loop
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
