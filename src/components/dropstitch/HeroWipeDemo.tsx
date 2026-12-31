import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  HERO_CLIPS,
  HERO_FPS,
  HERO_FRAMES,
  HERO_POSTER,
  type DemoMode,
} from "./heroDemoData";

const CLIP_BY_ID = Object.fromEntries(HERO_CLIPS.map((c) => [c.id, c])) as Record<
  DemoMode,
  (typeof HERO_CLIPS)[number]
>;

const HITCH_SET_BY_ID: Record<DemoMode, Set<number>> = {
  drop: new Set(CLIP_BY_ID.drop.hitchFrames),
  freeze: new Set(CLIP_BY_ID.freeze.hitchFrames),
  cadence: new Set(CLIP_BY_ID.cadence.hitchFrames),
};

export function HeroWipeDemo() {
  const [mode, setMode] = useState<DemoMode>("cadence");
  const [wipe, setWipe] = useState(0.5);
  const [playing, setPlaying] = useState(() =>
    typeof window !== "undefined"
      ? !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : true,
  );
  const [frameIdx, setFrameIdx] = useState(0);
  const [glitchNow, setGlitchNow] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const modeRef = useRef(mode);
  const wipeRef = useRef(wipe);
  const playingRef = useRef(playing);
  const visibleRef = useRef(true);
  const draggingRef = useRef(false);
  const lastUiFrameRef = useRef(-1);
  const lastGlitchRef = useRef(false);

  modeRef.current = mode;
  wipeRef.current = wipe;
  playingRef.current = playing;

  const activeClip = CLIP_BY_ID[mode];

  /**
   * Blit one frame from the single vertically stacked video (top = Before, bottom = After)
   * onto the 16:9 canvas with 0.00ms frame-exact sync across every browser and device.
   */
  const paintCurrentFrame = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return false;
    const vw = video.videoWidth;
    const fullH = video.videoHeight;
    if (!vw || fullH < 2) return false;

    const halfH = fullH / 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;

    const cw = canvas.width;
    const ch = canvas.height;
    const splitX = Math.max(1, Math.min(cw - 1, Math.round(cw * wipeRef.current)));
    const splitSrcX = (vw * splitX) / cw;

    // Left of divider: top half of stacked video (BEFORE — genuine defect)
    ctx.drawImage(video, 0, 0, splitSrcX, halfH, 0, 0, splitX, ch);
    // Right of divider: bottom half of stacked video (AFTER — genuine RIFE 4.26 repair)
    ctx.drawImage(video, splitSrcX, halfH, vw - splitSrcX, halfH, splitX, 0, cw - splitX, ch);

    const curIdx = Math.min(HERO_FRAMES - 1, Math.max(0, Math.floor(video.currentTime * HERO_FPS)));
    const hit = HITCH_SET_BY_ID[modeRef.current].has(curIdx);
    if (curIdx !== lastUiFrameRef.current || hit !== lastGlitchRef.current) {
      lastUiFrameRef.current = curIdx;
      lastGlitchRef.current = hit;
      setFrameIdx(curIdx);
      setGlitchNow(hit);
    }
    setHasVideoFrame((prev) => (prev ? prev : true));
    return true;
  }, []);

  // Pause decoding when scrolled off-screen or tab is hidden (0% idle CPU/GPU)
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const isVis = Boolean(entries[0]?.isIntersecting);
        visibleRef.current = isVis;
        const v = videoRef.current;
        if (!v) return;
        if (!isVis) {
          v.pause();
        } else if (playingRef.current && !document.hidden) {
          void v.play().catch(() => {
            /* autoplay blocked by browser policy */
          });
        }
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVis = () => {
      const v = videoRef.current;
      if (!v) return;
      if (document.hidden) {
        v.pause();
      } else if (playingRef.current && visibleRef.current) {
        void v.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Load clip on mode switch & sync play/pause state
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    let cancelled = false;
    lastUiFrameRef.current = -1;

    const seekToShowcasePause = () => {
      v.pause();
      v.currentTime = (CLIP_BY_ID[mode].pauseFrame + 0.5) / HERO_FPS;
    };

    const onLoadedData = () => {
      if (cancelled) return;
      if (playingRef.current && visibleRef.current && !document.hidden) {
        void v.play().catch(() => {
          if (!cancelled) {
            setPlaying(false);
            seekToShowcasePause();
          }
        });
      } else if (!playingRef.current) {
        seekToShowcasePause();
      }
      paintCurrentFrame();
    };

    const onSeeked = () => {
      if (!cancelled) paintCurrentFrame();
    };

    v.addEventListener("loadeddata", onLoadedData);
    v.addEventListener("seeked", onSeeked);

    if (v.readyState >= 2) {
      onLoadedData();
    }

    return () => {
      cancelled = true;
      v.removeEventListener("loadeddata", onLoadedData);
      v.removeEventListener("seeked", onSeeked);
    };
  }, [mode, paintCurrentFrame]);

  // React to play/pause button clicks
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) {
      if (visibleRef.current && !document.hidden) {
        void v.play().catch(() => setPlaying(false));
      }
    } else {
      v.pause();
      paintCurrentFrame();
    }
  }, [playing, paintCurrentFrame]);

  // Immediately re-blit when dragging the wipe divider while paused
  useEffect(() => {
    if (!playing) paintCurrentFrame();
  }, [wipe, playing, paintCurrentFrame]);

  // Frame-accurate presentation via requestVideoFrameCallback (zero browser throttling) with rAF fallback
  useEffect(() => {
    const v = videoRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
          cancelVideoFrameCallback?: (handle: number) => void;
        })
      | null;
    if (!v) return;

    let cancelled = false;
    let rvfcId = 0;
    let rafId = 0;

    if (typeof v.requestVideoFrameCallback === "function") {
      const onFrame = () => {
        if (cancelled) return;
        if (visibleRef.current && !document.hidden) {
          paintCurrentFrame();
        }
        rvfcId = v.requestVideoFrameCallback!(onFrame);
      };
      rvfcId = v.requestVideoFrameCallback(onFrame);
      return () => {
        cancelled = true;
        v.cancelVideoFrameCallback?.(rvfcId);
      };
    }

    const tick = () => {
      if (cancelled) return;
      if (visibleRef.current && !document.hidden && (!v.paused || !hasVideoFrame)) {
        paintCurrentFrame();
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [mode, paintCurrentFrame, hasVideoFrame]);

  const updateWipeFromClientX = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = Math.max(0.06, Math.min(0.94, (clientX - rect.left) / rect.width));
    wipeRef.current = next;
    setWipe(next);
    paintCurrentFrame();
  };

  // Real measured dual-line motion rhythm curves mapped cleanly into 560x44 SVG
  const graph = useMemo(() => {
    const { beforeScores, afterScores } = activeClip;
    const n = beforeScores.length;
    const maxVal = Math.max(26, ...beforeScores, ...afterScores);
    const toY = (val: number) => {
      const norm = Math.max(0, Math.min(1, val / maxVal));
      return 40 - norm * 35; // [5..40] inside 44px height
    };
    const beforePts: string[] = [];
    const afterPts: string[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i / Math.max(1, n - 1)) * 560;
      beforePts.push(`${x.toFixed(1)},${toY(beforeScores[i]!).toFixed(1)}`);
      afterPts.push(`${x.toFixed(1)},${toY(afterScores[i]!).toFixed(1)}`);
    }
    const sorted = [...afterScores].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)] ?? 14;
    return {
      before: beforePts.join(" "),
      after: afterPts.join(" "),
      medY: toY(med),
    };
  }, [activeClip]);

  const sec = Math.floor(frameIdx / HERO_FPS);
  const ff = frameIdx % HERO_FPS;
  const tc = `00:00:${String(sec).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
  const playheadPct = ((frameIdx / Math.max(1, HERO_FRAMES - 1)) * 100).toFixed(1);

  return (
    <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface shadow-[var(--shadow-soft)]">
      {/* Top defect archetype selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3.5 py-2">
        <div
          className="inline-flex rounded-[8px] border border-border bg-bg p-0.5"
          role="tablist"
          aria-label="Hitch preview mode"
        >
          {HERO_CLIPS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => setMode(m.id)}
              className={cn(
                "rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors",
                mode === m.id ? "ds-seg-active" : "text-muted hover:text-fg",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden font-mono text-xs tabular-nums text-subtle sm:inline">{tc}</span>
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause preview" : "Play preview"}
            title={playing ? "Pause preview" : "Play preview"}
            className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-bg text-muted transition-colors hover:border-border-strong hover:text-fg"
          >
            {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </button>
        </div>
      </div>

      {/* Live interactive A/B wipe stage — strictly 16:9, single stacked MP4 for 0ms drift */}
      <div
        ref={stageRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateWipeFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) updateWipeFromClientX(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        className="relative aspect-[16/9] w-full cursor-ew-resize select-none touch-none overflow-hidden bg-[#0a0b0d]"
      >
        {/* Full-size hardware-decoded video layer directly behind the opaque canvas (prevents 1px browser throttling) */}
        <video
          ref={videoRef}
          key={activeClip.src}
          src={activeClip.src}
          playsInline
          muted
          loop
          preload="auto"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 h-full w-full object-cover"
        />

        <canvas
          ref={canvasRef}
          width={854}
          height={480}
          className={cn(
            "relative z-10 block h-full w-full transition-opacity duration-200",
            hasVideoFrame ? "opacity-100" : "opacity-0",
          )}
        />

        {/* Instant first-paint poster above both until the first decoded frame paints onto canvas */}
        {!hasVideoFrame && (
          <img
            src={HERO_POSTER}
            alt="Before and after AI video stutter repair preview"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full object-cover"
          />
        )}

        {/* Clean corner labels */}
        <span
          className={cn(
            "pointer-events-none absolute left-3 top-3 z-30 inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium backdrop-blur-sm transition-colors",
            glitchNow ? "bg-danger/90 text-white" : "bg-black/70 text-white/90",
          )}
        >
          Before · {glitchNow ? activeClip.glitchTag.toLowerCase() : "original"}
        </span>

        <span className="pointer-events-none absolute right-3 top-3 z-30 inline-flex items-center gap-1.5 rounded-[6px] bg-black/70 px-2.5 py-1 text-xs font-medium text-[#7fe0ab] backdrop-blur-sm">
          After · RIFE 4.26
        </span>

        {/* Crisp white split line + clean handle */}
        <div
          className="pointer-events-none absolute inset-y-0 z-30 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_10px_rgba(0,0,0,0.45)]"
          style={{ left: `${(wipe * 100).toFixed(2)}%` }}
        >
          <button
            type="button"
            aria-label="Drag A/B wipe divider"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                const n = Math.max(0.06, wipeRef.current - 0.05);
                wipeRef.current = n;
                setWipe(n);
              }
              if (e.key === "ArrowRight") {
                const n = Math.min(0.94, wipeRef.current + 0.05);
                wipeRef.current = n;
                setWipe(n);
              }
            }}
            className="pointer-events-auto absolute left-1/2 top-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#111214] shadow-[0_2px_10px_rgba(0,0,0,0.3)] focus:outline-none focus:ring-2 focus:ring-white"
          >
            <ArrowLeftRight className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Synchronized mini motion-rhythm scope (real measured MAD curves) */}
      <div className="border-t border-border bg-[var(--ds-well)] px-3.5 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-muted">
            Motion rhythm
            <span className="hidden sm:inline"> · real RIFE 4.26 output</span>
          </span>
          <span className="shrink-0 font-mono text-[11.5px] font-medium text-ok">
            {activeClip.stat}
          </span>
        </div>
        <div className="relative h-9 w-full">
          <svg
            className="block h-full w-full"
            viewBox="0 0 560 44"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              x1="0"
              y1={graph.medY.toFixed(1)}
              x2="560"
              y2={graph.medY.toFixed(1)}
              stroke="var(--ds-border-strong)"
              strokeDasharray="3 3"
            />
            <polyline
              fill="none"
              stroke="var(--ds-muted)"
              strokeOpacity="0.6"
              strokeWidth="1.5"
              points={graph.before}
            />
            <polyline
              fill="none"
              stroke="var(--ds-ok)"
              strokeWidth="2"
              points={graph.after}
            />
          </svg>
          <span
            className="pointer-events-none absolute inset-y-0 w-px bg-fg/55"
            style={{ left: `${playheadPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
