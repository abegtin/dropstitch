import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  Download,
  Eye,
  Flame,
  Maximize2,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { buildDiffHeatmap } from "@/lib/dropstitch/qa";
import type { CadenceCell, FrameQaInfo, TaskMode } from "@/lib/dropstitch/types";

type ViewMode = "triplet" | "wipe" | "diff";

function paint(canvas: HTMLCanvasElement | null, img: ImageData | null) {
  if (!canvas || !img) return;
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")!.putImageData(img, 0, 0);
}

function downloadImageDataPng(img: ImageData, filename: string) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(img, 0, 0);
  c.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
  }, "image/png");
}

export function FrameInspector({
  previewA,
  previewB,
  previewMid,
  compareOrig,
  labelA,
  labelB,
  labelMid,
  qaInfo,
  busy,
  taskMode,
  currentCell,
  midCountOverride,
  onMidCountOverride,
  onNudgeCell,
  canRetest,
  onRetestOne,
  onZoom,
  clipStem,
  markIndex,
}: {
  previewA: ImageData | null;
  previewB: ImageData | null;
  previewMid: ImageData | null;
  compareOrig: ImageData | null;
  labelA: string;
  labelB: string;
  labelMid: string;
  qaInfo: FrameQaInfo | null;
  busy: boolean;
  taskMode: TaskMode;
  currentCell: CadenceCell | null;
  midCountOverride?: number;
  onMidCountOverride?: (n: number | undefined) => void;
  onNudgeCell?: (dStart: number, dEnd: number) => void;
  canRetest: boolean;
  onRetestOne: () => void;
  onZoom: (pane: "a" | "b" | "mid") => void;
  clipStem?: string;
  markIndex?: number;
}) {
  const [mode, setMode] = useState<ViewMode>("triplet");
  const [split, setSplit] = useState(50);

  const aRef = useRef<HTMLCanvasElement>(null);
  const bRef = useRef<HTMLCanvasElement>(null);
  const midRef = useRef<HTMLCanvasElement>(null);
  const wipeOrigRef = useRef<HTMLCanvasElement>(null);
  const wipeRepRef = useRef<HTMLCanvasElement>(null);
  const diffRef = useRef<HTMLCanvasElement>(null);

  const baseCompare = compareOrig ?? previewA;

  const diffImg = useMemo(() => {
    if (mode !== "diff" || !baseCompare || !previewMid) return null;
    return buildDiffHeatmap(baseCompare, previewMid, 4);
  }, [mode, baseCompare, previewMid]);

  useEffect(() => {
    if (mode === "triplet") {
      paint(aRef.current, previewA);
      paint(bRef.current, previewB);
      paint(midRef.current, previewMid);
    } else if (mode === "wipe") {
      paint(wipeOrigRef.current, baseCompare);
      paint(wipeRepRef.current, previewMid);
    } else if (mode === "diff") {
      paint(diffRef.current, diffImg);
    }
  }, [mode, previewA, previewB, previewMid, baseCompare, diffImg]);

  const stem = clipStem || "frame";
  const tag = markIndex != null ? `f${markIndex}` : "mark";

  return (
    <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg p-0.5">
            {(
              [
                ["triplet", "Triplet", Eye],
                ["wipe", "Wipe", Columns2],
                ["diff", "Diff 4×", Flame],
              ] as const
            ).map(([id, label, Icon]) => {
              const disabled = id !== "triplet" && !previewMid;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setMode(id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-xs font-medium transition-colors",
                    mode === id
                      ? "bg-surface-2 text-fg"
                      : "text-muted hover:text-fg disabled:opacity-35",
                  )}
                >
                  <Icon className="size-3.5" />
                  {label}
                </button>
              );
            })}
          </div>

          {/* Per-marker midCount override for Drops */}
          {(taskMode === "drops" || taskMode === "both") && onMidCountOverride && markIndex != null ? (
            <label className="inline-flex items-center gap-1.5 font-mono text-[10px] text-muted">
              Insert
              <select
                value={midCountOverride ?? 0}
                disabled={busy}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onMidCountOverride(v === 0 ? undefined : v);
                }}
                className="h-6 rounded border border-border bg-bg px-1.5 font-mono text-[10px] text-fg"
              >
                <option value={0}>Global</option>
                <option value={1}>1f</option>
                <option value={2}>2f</option>
                <option value={3}>3f</option>
                <option value={4}>4f</option>
              </select>
            </label>
          ) : null}

          {/* Manual cadence cell anchor nudge controls */}
          {taskMode === "cadence" && currentCell && onNudgeCell ? (
            <div className="inline-flex items-center gap-1 rounded border border-border bg-bg px-1.5 py-0.5 font-mono text-[10px] text-muted">
              <span>f{currentCell.start}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => onNudgeCell(-1, 0)}
                title="Expand cell start earlier (-1f)"
                className="rounded px-1 hover:bg-surface-2 hover:text-fg"
              >
                ←
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onNudgeCell(1, 0)}
                title="Tighten cell start (+1f)"
                className="rounded px-1 hover:bg-surface-2 hover:text-fg"
              >
                →
              </button>
              <span className="text-subtle">..</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => onNudgeCell(0, -1)}
                title="Tighten cell end (-1f)"
                className="rounded px-1 hover:bg-surface-2 hover:text-fg"
              >
                ←
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onNudgeCell(0, 1)}
                title="Expand cell end later (+1f)"
                className="rounded px-1 hover:bg-surface-2 hover:text-fg"
              >
                →
              </button>
              <span>f{currentCell.end}</span>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {qaInfo ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 font-mono text-[11px]",
                qaInfo.softWarning ? "text-warn" : "text-ok",
              )}
              title="Laplacian sharpness ratio vs neighbors & Structural Similarity (SSIM)"
            >
              {qaInfo.softWarning ? (
                <AlertTriangle className="size-3.5" />
              ) : (
                <CheckCircle2 className="size-3.5" />
              )}
              Sharp {qaInfo.sharpRatio.toFixed(2)}×
              {typeof qaInfo.ssim === "number" ? ` · SSIM ${qaInfo.ssim.toFixed(3)}` : ""}
              {` · ${qaInfo.backend} · ${
                qaInfo.ms >= 1000 ? `${(qaInfo.ms / 1000).toFixed(1)}s` : `${qaInfo.ms}ms`
              }`}
            </span>
          ) : null}
          {canRetest ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={onRetestOne}
              title="Run selected model on just this single mark"
            >
              <RefreshCw className="size-3.5" />
              {previewMid ? "Re-run" : "Test mark"}
            </Button>
          ) : null}
        </div>
      </div>

      {mode === "triplet" ? (
        <div className="grid gap-2.5 sm:grid-cols-3">
          {[
            {
              ref: aRef,
              img: previewA,
              label: labelA,
              key: "a" as const,
              enabled: Boolean(previewA),
              accent: false,
            },
            {
              ref: bRef,
              img: previewB,
              label: labelB,
              key: "b" as const,
              enabled: Boolean(previewB),
              accent: false,
            },
            {
              ref: midRef,
              img: previewMid,
              label: labelMid,
              key: "mid" as const,
              enabled: Boolean(previewMid),
              accent: true,
            },
          ].map((pane) => (
            <div key={pane.key}>
              <div className="mb-1 flex items-center justify-between gap-1">
                <p
                  className={cn(
                    "flex items-center gap-1 text-[11px] font-medium",
                    pane.accent ? "text-ok" : "text-muted",
                  )}
                >
                  {pane.label}
                  {pane.enabled ? <Maximize2 className="size-3 opacity-55" /> : null}
                </p>
                {pane.img ? (
                  <button
                    type="button"
                    onClick={() => downloadImageDataPng(pane.img!, `${stem}-${tag}-${pane.key}.png`)}
                    title={`Save ${pane.label} as PNG`}
                    className="rounded p-0.5 text-subtle hover:bg-surface-2 hover:text-fg"
                  >
                    <Download className="size-3" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                disabled={!pane.enabled}
                onClick={() => onZoom(pane.key)}
                title={pane.enabled ? "Click to enlarge (← → flip panes, 2× zoom)" : undefined}
                className={cn(
                  "block w-full overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg",
                  pane.enabled ? "cursor-zoom-in hover:border-border-strong" : "cursor-default",
                )}
              >
                <canvas ref={pane.ref} className="w-full bg-bg" />
              </button>
            </div>
          ))}
        </div>
      ) : mode === "wipe" && previewMid && baseCompare ? (
        <div>
          <div className="relative select-none overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg">
            <canvas ref={wipeOrigRef} className="block w-full" />
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            >
              <canvas ref={wipeRepRef} className="block h-full w-full" />
            </div>
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-fg shadow"
              style={{ left: `${split}%` }}
            />
            <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-[#7fe0ab]">
              Repaired
            </span>
            <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white/90">
              Original
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              aria-label="A/B wipe split position"
              onChange={(e) => setSplit(Number(e.target.value))}
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
            />
          </div>
          <p className="mt-1.5 font-mono text-[10px] text-subtle">
            Drag horizontally to wipe Repaired (left) vs Original (right).
          </p>
        </div>
      ) : mode === "diff" && diffImg ? (
        <div>
          <div className="overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg">
            <canvas ref={diffRef} className="block w-full" />
          </div>
          <p className="mt-1.5 text-[11px] text-subtle">
            4× amplified pixel residual (dark = identical, bright red = synthesized displacement).
          </p>
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-subtle">
          Click “Test mark” or run repair to inspect synthesized pixels here.
        </p>
      )}
    </div>
  );
}
