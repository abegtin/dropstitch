import { useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { localRobustZ, median } from "@/lib/dropstitch/detect";
import { timecode } from "@/lib/dropstitch/format";
import type {
  CadenceCell,
  FrameQaInfo,
  JumpMarker,
  SceneCut,
  ScoreGraphMode,
} from "@/lib/dropstitch/types";

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

function cursorFor(kind: "pan" | "new" | "move" | "left" | "right") {
  if (kind === "left" || kind === "right") return "ew-resize";
  if (kind === "move" || kind === "pan") return "grab";
  return "crosshair";
}

function markerColor(m: JumpMarker, isSelected: boolean, isDark: boolean) {
  if (isSelected) return isDark ? "#4cc38a" : "#15804b";
  if (m.kind === "freeze") return isDark ? "#8fa3b8" : "#475569";
  if (m.kind === "cadence") return isDark ? "rgba(241,242,244,0.6)" : "rgba(17,18,20,0.5)";
  return isDark ? "#d65a4f" : "#c83e32";
}

export function ScoreGraph({
  scores,
  scoresAfter,
  markers,
  sceneCuts = [],
  cadenceCells = [],
  frameQa,
  threshold = 2.6,
  selectedAfter,
  fps,
  onSeek,
  onToggleMark,
  selection,
  onSelect,
  playhead,
}: {
  scores: number[];
  scoresAfter?: number[] | null;
  markers: JumpMarker[];
  sceneCuts?: SceneCut[];
  cadenceCells?: CadenceCell[];
  frameQa?: Map<number, FrameQaInfo>;
  threshold?: number;
  selectedAfter: number | null;
  fps: number;
  onSeek: (afterIndex: number) => void;
  onToggleMark?: (afterIndex: number) => void;
  selection: { from: number; to: number } | null;
  onSelect: (range: { from: number; to: number } | null) => void;
  playhead: number | null;
}) {
  const mainRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState(96);
  const [origin, setOrigin] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [tipX, setTipX] = useState(0);
  const [metricMode, setMetricMode] = useState<ScoreGraphMode>("mad");
  const [themeRev, setThemeRev] = useState(0);

  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const obs = new MutationObserver(() => setThemeRev((r) => r + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  const drag = useRef<
    | { kind: "pan"; x: number; origin: number }
    | { kind: "new"; start: number }
    | { kind: "move"; from: number; to: number; grab: number }
    | { kind: "left"; to: number }
    | { kind: "right"; from: number }
    | null
  >(null);
  const moved = useRef(false);
  const startFrame = useRef(0);

  const cutSet = useMemo(() => new Set(sceneCuts.map((c) => c.afterIndex)), [sceneCuts]);
  const zScores = useMemo(
    () => (metricMode === "zscore" ? localRobustZ(scores, 16, cutSet).map((v) => Math.max(0, v)) : null),
    [metricMode, scores, cutSet],
  );
  const activeSeries = zScores ?? scores;
  const medMad = useMemo(() => median(scores) || 1, [scores]);

  // Approximate visual threshold line height in current metric units
  const thresholdLevel = useMemo(() => {
    if (metricMode === "zscore") return Math.max(0.25, threshold);
    const ratio = 1.02 + Math.max(0, threshold - 0.25) * 0.234;
    return medMad * ratio;
  }, [metricMode, threshold, medMad]);

  const n = activeSeries.length;
  const visSpan = n < 2 ? 2 : clamp(span, 24, n);
  const visOrigin = clamp(origin, 0, Math.max(0, n - visSpan));

  useEffect(() => {
    if (n < 2) return;
    setSpan((s) => clamp(s, 24, n));
    setOrigin((o) => clamp(o, 0, Math.max(0, n - clamp(span, 24, n))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);

  useEffect(() => {
    if (selectedAfter == null || n < 2) return;
    setOrigin((o) => {
      const end = o + visSpan;
      if (selectedAfter < o + 4 || selectedAfter > end - 5) {
        return clamp(selectedAfter - Math.floor(visSpan / 2), 0, Math.max(0, n - visSpan));
      }
      return o;
    });
  }, [selectedAfter, n, visSpan]);

  useEffect(() => {
    const canvas = mainRef.current;
    if (!canvas || n < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 320;
    const cssH = canvas.clientHeight || 138;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const isDark = document.documentElement.dataset.theme === "dark";
    const bgMain = isDark ? "#0c0d0f" : "#f7f8fa";
    const bgRuler = isDark ? "#101113" : "#eef0f3";
    const gridCol = isDark ? "rgba(241,242,244,0.05)" : "rgba(17,18,20,0.06)";
    const okCol = isDark ? "#4cc38a" : "#15804b";
    const fgCol = isDark ? "#f1f2f4" : "#111214";
    const mutedCol = isDark ? "#8d929d" : "#676c75";
    const cutCol = isDark ? "rgba(241,242,244,0.65)" : "rgba(17,18,20,0.55)";

    ctx.fillStyle = bgMain;
    ctx.fillRect(0, 0, cssW, cssH);

    const padX = 8;
    const padTop = 8;
    const rulerH = 16;
    const h = cssH - padTop - rulerH - 4;
    const last = visOrigin + visSpan - 1;
    const slice = activeSeries.slice(visOrigin, last + 1);
    const afterSlice =
      metricMode === "mad" && scoresAfter ? scoresAfter.slice(visOrigin, last + 1) : null;
    const max = Math.max(...slice, ...(afterSlice ?? [0]), thresholdLevel * 1.1, 1e-6);
    const step = (cssW - padX * 2) / Math.max(1, visSpan - 1);

    // Subtle horizontal guide lines
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const gy = Math.round(padTop + h * frac) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padX, gy);
      ctx.lineTo(cssW - padX, gy);
      ctx.stroke();
    }

    // Cadence smoothing spans [start..end]
    for (const cell of cadenceCells) {
      if (cell.end < visOrigin || cell.start > last) continue;
      const x0 = padX + (clamp(cell.start, visOrigin, last) - visOrigin) * step;
      const x1 = padX + (clamp(cell.end - 1, visOrigin, last) - visOrigin) * step;
      ctx.fillStyle = isDark ? "rgba(241,242,244,0.07)" : "rgba(17,18,20,0.06)";
      ctx.fillRect(x0, 0, Math.max(4, x1 - x0 + step * 0.5), cssH - rulerH);
    }

    // Live sensitivity threshold line
    const threshY = padTop + h - (thresholdLevel / max) * h;
    if (threshY >= padTop && threshY <= padTop + h) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isDark ? "rgba(241,242,244,0.28)" : "rgba(17,18,20,0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, Math.round(threshY) + 0.5);
      ctx.lineTo(cssW - padX, Math.round(threshY) + 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // Primary motion / Z-score curve
    ctx.beginPath();
    ctx.strokeStyle = afterSlice
      ? isDark
        ? "rgba(152,156,166,0.42)"
        : "rgba(85,89,97,0.42)"
      : mutedCol;
    ctx.lineWidth = 1.5;
    for (let k = 0; k < slice.length; k++) {
      const x = padX + k * step;
      const y = padTop + h - (slice[k]! / max) * h;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Real post-repair motion curve overlay
    if (afterSlice && afterSlice.length === slice.length) {
      ctx.beginPath();
      ctx.strokeStyle = okCol;
      ctx.lineWidth = 2;
      for (let k = 0; k < afterSlice.length; k++) {
        const x = padX + k * step;
        const y = padTop + h - (afterSlice[k]! / max) * h;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Detected hard scene cuts
    if (sceneCuts.length) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = cutCol;
      ctx.lineWidth = 1.5;
      for (const c of sceneCuts) {
        if (c.afterIndex < visOrigin || c.afterIndex > last) continue;
        const x = padX + (c.afterIndex - visOrigin) * step;
        ctx.beginPath();
        ctx.moveTo(x, 2);
        ctx.lineTo(x, cssH - rulerH);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Active markers
    const marked = new Set(markers.map((m) => m.afterIndex));
    for (const m of markers) {
      if (m.afterIndex < visOrigin || m.afterIndex > last) continue;
      const x = padX + (m.afterIndex - visOrigin) * step;
      const isSel = m.afterIndex === selectedAfter;
      ctx.strokeStyle = markerColor(m, isSel, isDark);
      ctx.lineWidth = isSel ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x, cssH - rulerH);
      ctx.stroke();
    }

    // Soft-warning dots plotted directly on the graph
    if (frameQa && frameQa.size > 0) {
      for (const [idx, info] of frameQa) {
        if (!info.softWarning || idx < visOrigin || idx > last) continue;
        const x = padX + (idx - visOrigin) * step;
        const val = activeSeries[idx] ?? 0;
        const y = padTop + h - (val / max) * h;
        ctx.fillStyle = isDark ? "#d65a4f" : "#c83e32";
        ctx.beginPath();
        ctx.arc(x, Math.max(8, y), 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = bgMain;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    if (
      selectedAfter != null &&
      !marked.has(selectedAfter) &&
      selectedAfter >= visOrigin &&
      selectedAfter <= last
    ) {
      const x = padX + (selectedAfter - visOrigin) * step;
      ctx.strokeStyle = okCol;
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x, cssH - rulerH);
      ctx.stroke();
    }

    if (hover != null && hover >= visOrigin && hover <= last) {
      const x = padX + (hover - visOrigin) * step;
      ctx.strokeStyle = isDark ? "rgba(241,242,244,0.35)" : "rgba(17,18,20,0.3)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x, cssH - rulerH);
      ctx.stroke();
    }

    if (selection) {
      const a = Math.min(selection.from, selection.to);
      const b = Math.max(selection.from, selection.to);
      const x0 = padX + (clamp(a, visOrigin, last) - visOrigin) * step;
      const x1 = padX + (clamp(b, visOrigin, last) - visOrigin) * step;
      if (b >= visOrigin && a <= last) {
        ctx.fillStyle = isDark ? "rgba(76,195,138,0.16)" : "rgba(21,128,75,0.12)";
        ctx.fillRect(Math.min(x0, x1), 0, Math.max(3, Math.abs(x1 - x0)), cssH - rulerH);
        ctx.strokeStyle = okCol;
        ctx.strokeRect(
          Math.min(x0, x1) + 0.5,
          1,
          Math.max(3, Math.abs(x1 - x0)) - 1,
          cssH - rulerH - 2,
        );
      }
    }

    if (playhead != null && playhead >= visOrigin && playhead <= last) {
      const x = padX + (playhead - visOrigin) * step;
      ctx.strokeStyle = fgCol;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x, cssH - rulerH);
      ctx.stroke();
    }

    // Bottom X-axis frame / time ruler ticks
    const rulerTop = cssH - rulerH;
    ctx.fillStyle = bgRuler;
    ctx.fillRect(0, rulerTop, cssW, rulerH);
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerTop + 0.5);
    ctx.lineTo(cssW, rulerTop + 0.5);
    ctx.stroke();

    const tickCandidates = [5, 10, 20, 24, 25, 30, 50, 100, 200, 500];
    const targetTicks = Math.max(3, Math.floor(cssW / 85));
    const rawStep = visSpan / targetTicks;
    const tickStep = tickCandidates.find((c) => c >= rawStep) ?? 500;
    const firstTick = Math.ceil(visOrigin / tickStep) * tickStep;

    ctx.fillStyle = mutedCol;
    ctx.font = '10px "Public Sans", system-ui, sans-serif';
    ctx.textBaseline = "middle";
    for (let f = firstTick; f <= last; f += tickStep) {
      const x = padX + (f - visOrigin) * step;
      ctx.strokeStyle = isDark ? "rgba(241,242,244,0.18)" : "rgba(17,18,20,0.18)";
      ctx.beginPath();
      ctx.moveTo(x, rulerTop);
      ctx.lineTo(x, rulerTop + 4);
      ctx.stroke();
      const label = `f${f}`;
      if (x < cssW - 32) {
        ctx.fillText(label, x + 3, rulerTop + rulerH / 2 + 1);
      }
    }
  }, [
    activeSeries,
    scoresAfter,
    metricMode,
    thresholdLevel,
    markers,
    sceneCuts,
    cadenceCells,
    frameQa,
    selectedAfter,
    hover,
    visOrigin,
    visSpan,
    n,
    selection,
    playhead,
    themeRev,
  ]);

  useEffect(() => {
    const canvas = miniRef.current;
    if (!canvas || n < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 320;
    const cssH = canvas.clientHeight || 24;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const isDark = document.documentElement.dataset.theme === "dark";
    ctx.fillStyle = isDark ? "#0c0d0f" : "#eef0f3";
    ctx.fillRect(0, 0, cssW, cssH);
    const max = Math.max(...activeSeries, 1e-6);
    ctx.beginPath();
    ctx.strokeStyle = isDark ? "#4a4e57" : "#9aa0aa";
    ctx.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const x = (i / Math.max(1, n - 1)) * cssW;
      const y = cssH - 2 - (activeSeries[i]! / max) * (cssH - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    for (const c of sceneCuts) {
      const x = (c.afterIndex / Math.max(1, n - 1)) * cssW;
      ctx.strokeStyle = isDark ? "rgba(241,242,244,0.65)" : "rgba(17,18,20,0.55)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    }

    for (const m of markers) {
      const x = (m.afterIndex / Math.max(1, n - 1)) * cssW;
      ctx.strokeStyle = markerColor(m, m.afterIndex === selectedAfter, isDark);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    }

    const x0 = (visOrigin / Math.max(1, n - 1)) * cssW;
    const x1 = ((visOrigin + visSpan - 1) / Math.max(1, n - 1)) * cssW;
    ctx.fillStyle = isDark ? "rgba(241,242,244,0.1)" : "rgba(17,18,20,0.08)";
    ctx.fillRect(x0, 0, Math.max(4, x1 - x0), cssH);
    ctx.strokeStyle = isDark ? "rgba(241,242,244,0.35)" : "rgba(17,18,20,0.3)";
    ctx.strokeRect(x0 + 0.5, 0.5, Math.max(4, x1 - x0) - 1, cssH - 1);

    if (selection) {
      const a = Math.min(selection.from, selection.to);
      const b = Math.max(selection.from, selection.to);
      const sx = (a / Math.max(1, n - 1)) * cssW;
      const ex = (b / Math.max(1, n - 1)) * cssW;
      ctx.fillStyle = isDark ? "rgba(76,195,138,0.28)" : "rgba(21,128,75,0.2)";
      ctx.fillRect(Math.min(sx, ex), 0, Math.max(3, Math.abs(ex - sx)), cssH);
    }
    if (playhead != null) {
      const x = (playhead / Math.max(1, n - 1)) * cssW;
      ctx.strokeStyle = isDark ? "#f1f2f4" : "#111214";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    }
  }, [activeSeries, markers, sceneCuts, selectedAfter, visOrigin, visSpan, n, selection, playhead, themeRev]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (n < 2) return;
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        const pan = Math.round((e.deltaX || e.deltaY) * 0.08);
        setOrigin((o) => clamp(o + pan, 0, Math.max(0, n - visSpan)));
        return;
      }
      const dir = e.deltaY > 0 ? 1.18 : 1 / 1.18;
      const nextSpan = clamp(Math.round(visSpan * dir), 24, n);
      const focus = hover ?? selectedAfter ?? visOrigin + visSpan / 2;
      setSpan(nextSpan);
      setOrigin(clamp(Math.round(focus - nextSpan / 2), 0, Math.max(0, n - nextSpan)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [n, visSpan, visOrigin, hover, selectedAfter]);

  const frameFromMain = (clientX: number) => {
    const canvas = mainRef.current;
    if (!canvas || n < 2) return 0;
    const rect = canvas.getBoundingClientRect();
    const pad = 8;
    const t = (clientX - rect.left - pad) / Math.max(1, rect.width - pad * 2);
    return clamp(visOrigin + Math.round(t * Math.max(visSpan - 1, 1)), 0, n - 1);
  };

  const frameFromMini = (clientX: number) => {
    const canvas = miniRef.current;
    if (!canvas || n < 2) return 0;
    const rect = canvas.getBoundingClientRect();
    const t = (clientX - rect.left) / Math.max(1, rect.width);
    return clamp(Math.round(t * (n - 1)), 0, n - 1);
  };

  const hitKind = (i: number, alt: boolean): "pan" | "new" | "move" | "left" | "right" => {
    if (alt) return "pan";
    if (!selection) return "new";
    const a = Math.min(selection.from, selection.to);
    const b = Math.max(selection.from, selection.to);
    const edge = Math.max(2, Math.round(visSpan * 0.04));
    if (Math.abs(i - a) <= edge) return "left";
    if (Math.abs(i - b) <= edge) return "right";
    if (i >= a && i <= b) return "move";
    return "new";
  };

  const zoomBy = (factor: number) => {
    const nextSpan = clamp(Math.round(visSpan * factor), 24, n);
    const focus = playhead ?? selectedAfter ?? visOrigin + visSpan / 2;
    setSpan(nextSpan);
    setOrigin(clamp(Math.round(focus - nextSpan / 2), 0, Math.max(0, n - nextSpan)));
  };

  const hoverVal = hover != null ? activeSeries[hover] : null;
  const hoverAfter =
    hover != null && metricMode === "mad" && scoresAfter ? scoresAfter[hover] : null;
  const hoverCut = hover != null ? sceneCuts.find((c) => c.afterIndex === hover) : undefined;
  const hoverQa = hover != null ? frameQa?.get(hover) : undefined;
  const hoverKind = hover != null ? hitKind(hover, false) : "new";

  return (
    <div ref={wrapRef} className="relative">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[10px] text-subtle">
          f{visOrigin}–{visOrigin + visSpan - 1} / {Math.max(0, n - 1)} · drag range · click scrub ·
          dbl-click mark
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <div className="flex items-center rounded border border-border bg-bg p-0.5 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => setMetricMode("mad")}
              className={cn(
                "rounded px-1.5 py-0.5",
                metricMode === "mad" ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
              )}
            >
              MAD
            </button>
            <button
              type="button"
              onClick={() => setMetricMode("zscore")}
              title="Local rolling Z-score (highlights subtle slow-segment drops)"
              className={cn(
                "rounded px-1.5 py-0.5",
                metricMode === "zscore" ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
              )}
            >
              Local Z
            </button>
          </div>
          <button
            type="button"
            title="Zoom in"
            className="rounded border border-border p-1 text-muted hover:text-fg"
            onClick={() => zoomBy(0.65)}
          >
            <ZoomIn className="size-3" />
          </button>
          <button
            type="button"
            title="Zoom out"
            className="rounded border border-border p-1 text-muted hover:text-fg"
            onClick={() => zoomBy(1.5)}
          >
            <ZoomOut className="size-3" />
          </button>
          {selection ? (
            <button
              type="button"
              className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-ok hover:border-ok/60"
              onClick={() => {
                const a = Math.min(selection.from, selection.to);
                const b = Math.max(selection.from, selection.to);
                const pad = 6;
                const next = clamp(b - a + pad * 2, 24, n);
                setSpan(next);
                setOrigin(clamp(a - pad, 0, Math.max(0, n - next)));
              }}
            >
              Sel
            </button>
          ) : null}
          <button
            type="button"
            className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted hover:text-fg"
            onClick={() => onSelect(null)}
          >
            Clear
          </button>
          <button
            type="button"
            className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted hover:text-fg"
            onClick={() => {
              setSpan(n);
              setOrigin(0);
            }}
          >
            Fit
          </button>
          <button
            type="button"
            className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted hover:text-fg"
            onClick={() => {
              if (selectedAfter == null) return;
              const next = clamp(48, 24, n);
              setSpan(next);
              setOrigin(clamp(selectedAfter - Math.floor(next / 2), 0, Math.max(0, n - next)));
            }}
          >
            Focus
          </button>
        </div>
      </div>

      <canvas
        ref={mainRef}
        className="h-[138px] w-full rounded-[var(--radius-sm)]"
        style={{ cursor: cursorFor(hoverKind) }}
        onDoubleClick={(e) => {
          const i = frameFromMain(e.clientX);
          onToggleMark?.(i);
        }}
        onPointerDown={(e) => {
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          const i = frameFromMain(e.clientX);
          moved.current = false;
          startFrame.current = i;
          const kind = hitKind(i, e.altKey || e.metaKey);
          if (kind === "pan") {
            drag.current = { kind: "pan", x: e.clientX, origin: visOrigin };
          } else if (kind === "move" && selection) {
            drag.current = {
              kind: "move",
              from: Math.min(selection.from, selection.to),
              to: Math.max(selection.from, selection.to),
              grab: i,
            };
          } else if (kind === "left" && selection) {
            drag.current = { kind: "left", to: Math.max(selection.from, selection.to) };
          } else if (kind === "right" && selection) {
            drag.current = { kind: "right", from: Math.min(selection.from, selection.to) };
          } else {
            drag.current = { kind: "new", start: i };
          }
        }}
        onPointerMove={(e) => {
          const i = frameFromMain(e.clientX);
          setHover(i);
          const rect = wrapRef.current?.getBoundingClientRect();
          setTipX(e.clientX - (rect?.left ?? 0));
          const d = drag.current;
          if (!d) return;
          if (i !== startFrame.current) moved.current = true;
          if (d.kind === "pan") {
            const canvas = mainRef.current;
            if (!canvas) return;
            const pxPer = canvas.clientWidth / Math.max(1, visSpan);
            const dFrames = Math.round((d.x - e.clientX) / Math.max(1, pxPer));
            setOrigin(clamp(d.origin + dFrames, 0, Math.max(0, n - visSpan)));
            return;
          }
          if (d.kind === "new") {
            onSelect({ from: d.start, to: i });
            return;
          }
          if (d.kind === "move") {
            const width = d.to - d.from;
            const nextFrom = clamp(d.from + (i - d.grab), 0, Math.max(0, n - 1 - width));
            onSelect({ from: nextFrom, to: nextFrom + width });
            return;
          }
          if (d.kind === "left") {
            onSelect({ from: Math.min(i, d.to), to: Math.max(i, d.to) });
            return;
          }
          onSelect({ from: Math.min(d.from, i), to: Math.max(d.from, i) });
        }}
        onPointerUp={(e) => {
          const started = drag.current;
          drag.current = null;
          if (!started) return;
          const endFrame = frameFromMain(e.clientX);
          if (!moved.current) {
            onSeek(endFrame);
            if (started.kind === "new") onSelect(null);
          } else if (started.kind === "new") {
            onSeek(Math.min(started.start, endFrame));
          } else if (started.kind === "left") {
            onSeek(Math.min(endFrame, started.to));
          } else if (started.kind === "right") {
            onSeek(Math.max(started.from, endFrame));
          }
        }}
        onPointerLeave={() => {
          if (!drag.current) setHover(null);
        }}
      />
      <canvas
        ref={miniRef}
        className="mt-1 h-6 w-full cursor-pointer rounded-[var(--radius-sm)]"
        onPointerDown={(e) => {
          const i = frameFromMini(e.clientX);
          setOrigin(clamp(i - Math.floor(visSpan / 2), 0, Math.max(0, n - visSpan)));
        }}
      />
      {hover != null && hoverVal != null ? (
        <div
          className="pointer-events-none absolute top-8 z-10 max-w-[85%] rounded border border-border bg-bg/95 px-2 py-1 font-mono text-[10px] text-fg shadow-lg"
          style={{ left: clamp(tipX + 10, 8, 300) }}
        >
          f{hover} · {timecode(hover, fps)} · {metricMode === "zscore" ? "Z" : "MAD"}{" "}
          {hoverVal.toFixed(2)}
          {hoverAfter != null ? ` → ${hoverAfter.toFixed(2)}` : ""}
          {hoverQa ? ` · sharp ${hoverQa.sharpRatio.toFixed(2)}×` : ""}
          {hoverCut ? ` · Cut (NCC ${hoverCut.ncc.toFixed(2)})` : ""}
        </div>
      ) : null}
    </div>
  );
}
