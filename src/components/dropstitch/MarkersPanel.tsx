import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  Filter,
  Flag,
  Plus,
  Redo2,
  Trash2,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/dropstitch/UiPrimitives";
import { cn } from "@/lib/utils";
import { formatTimecode } from "@/lib/dropstitch/format";
import type {
  FrameQaInfo,
  JumpMarker,
  MarkerReviewStatus,
  TaskMode,
  TimecodeFormat,
} from "@/lib/dropstitch/types";

export function MarkersPanel({
  markers,
  selected,
  onSelect,
  taskMode,
  fps,
  timecodeFormat,
  frameQa,
  failedSet,
  scrub,
  busy,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAdd,
  onRemove,
  onToggleReview,
  onBulkKeepInRange,
  onBulkDropInRange,
  onBulkKeepCadence,
  onBulkClearAll,
  onJumpNextWarning,
}: {
  markers: JumpMarker[];
  selected: number;
  onSelect: (index: number) => void;
  taskMode: TaskMode;
  fps: number;
  timecodeFormat: TimecodeFormat;
  frameQa: Map<number, FrameQaInfo>;
  failedSet: Set<number>;
  scrub: { from: number; to: number } | null;
  busy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onAdd: () => void;
  onRemove: () => void;
  onToggleReview: (markerIndex: number) => void;
  onBulkKeepInRange: () => void;
  onBulkDropInRange: () => void;
  onBulkKeepCadence: () => void;
  onBulkClearAll: () => void;
  onJumpNextWarning: () => void;
}) {
  const [sortBy, setSortBy] = useState<"time" | "score">("time");
  const [bulkOpen, setBulkOpen] = useState(false);

  const ordered = useMemo(() => {
    const withIdx = markers.map((m, idx) => ({ m, idx }));
    if (sortBy === "score") {
      withIdx.sort((a, b) => b.m.score - a.m.score);
    }
    return withIdx;
  }, [markers, sortBy]);

  const approvedCount = markers.filter((m) => m.review === "approved").length;
  const warningCount = useMemo(() => {
    let c = 0;
    for (const q of frameQa.values()) if (q.softWarning) c++;
    return c;
  }, [frameQa]);

  const nextStatusLabel = (r?: MarkerReviewStatus) =>
    r === "approved" ? "Approved" : r === "flagged" ? "Flagged" : "Unreviewed";

  return (
    <Panel title="Markers">
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted">
        <span className="font-mono text-[11px] tabular-nums">
          {markers.length} {taskMode === "cadence" ? "cells" : "marks"}
          {approvedCount > 0 ? <span className="text-ok"> · {approvedCount}✓</span> : null}
        </span>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setSortBy((s) => (s === "time" ? "score" : "time"))}
            title={`Sort by ${sortBy === "time" ? "score" : "frame order"}`}
            className={cn(
              "rounded p-1 hover:bg-surface-2 hover:text-fg",
              sortBy === "score" && "text-warn",
            )}
          >
            <ArrowUpDown className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setBulkOpen((v) => !v)}
            title="Bulk marker tools"
            className={cn(
              "rounded p-1 hover:bg-surface-2 hover:text-fg",
              bulkOpen && "bg-surface-2 text-fg",
            )}
          >
            <Filter className="size-3" />
          </button>
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo || busy}
            title="Undo (⌘Z)"
            className="rounded p-1 hover:bg-surface-2 hover:text-fg disabled:opacity-35"
          >
            <Undo2 className="size-3" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo || busy}
            title="Redo (⌘⇧Z)"
            className="rounded p-1 hover:bg-surface-2 hover:text-fg disabled:opacity-35"
          >
            <Redo2 className="size-3" />
          </button>
        </div>
      </div>

      {/* Bulk Marker Tools drawer */}
      {bulkOpen ? (
        <div className="mt-2 grid grid-cols-2 gap-1 rounded-[var(--radius-sm)] border border-border bg-bg p-1.5 font-mono text-[10px]">
          <button
            type="button"
            disabled={!scrub || busy}
            onClick={() => {
              onBulkKeepInRange();
              setBulkOpen(false);
            }}
            className="rounded px-1.5 py-1 text-left text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-35"
          >
            Keep in In–Out
          </button>
          <button
            type="button"
            disabled={!scrub || busy}
            onClick={() => {
              onBulkDropInRange();
              setBulkOpen(false);
            }}
            className="rounded px-1.5 py-1 text-left text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-35"
          >
            Drop in In–Out
          </button>
          <button
            type="button"
            disabled={!markers.some((m) => m.cadenceAligned) || busy}
            onClick={() => {
              onBulkKeepCadence();
              setBulkOpen(false);
            }}
            className="rounded px-1.5 py-1 text-left text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-35"
          >
            Cadence-only
          </button>
          <button
            type="button"
            disabled={!markers.length || busy}
            onClick={() => {
              onBulkClearAll();
              setBulkOpen(false);
            }}
            className="rounded px-1.5 py-1 text-left text-danger/90 hover:bg-surface-2 disabled:opacity-35"
          >
            Clear all
          </button>
        </div>
      ) : null}

      {warningCount > 0 ? (
        <button
          type="button"
          onClick={onJumpNextWarning}
          className="mt-2 flex w-full items-center justify-between rounded-[var(--radius-sm)] border border-warn/30 bg-bg px-2 py-1 font-mono text-[10px] text-warn hover:bg-surface-2"
          title="Jump to next soft-warning frame (N)"
        >
          <span className="inline-flex items-center gap-1">
            <AlertTriangle className="size-3" /> {warningCount} soft warning
            {warningCount === 1 ? "" : "s"}
          </span>
          <span>Next (N) →</span>
        </button>
      ) : null}

      <div className="mt-2 max-h-52 overflow-auto">
        {ordered.length === 0 ? (
          <p className="text-xs text-subtle">
            No markers — lower sensitivity or click a thumbnail.
          </p>
        ) : (
          ordered.map(({ m, idx }) => {
            const qa = frameQa.get(m.afterIndex);
            const isFailed = failedSet.has(m.afterIndex);
            return (
              <div
                key={`${m.afterIndex}-${idx}`}
                className={cn(
                  "flex items-center justify-between gap-1 rounded px-1.5 py-1 font-mono text-xs tabular-nums",
                  idx === selected ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(idx)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="truncate">
                    {timecodeFormat === "frames"
                      ? `f${m.afterIndex}`
                      : `f${m.afterIndex} · ${formatTimecode(m.afterIndex, fps, timecodeFormat)}`}
                  </span>
                  {m.midCountOverride ? (
                    <span className="rounded bg-bg px-1 text-[9px] text-accent">
                      ×{m.midCountOverride}
                    </span>
                  ) : null}
                  {qa?.softWarning ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-warn"
                      title="Softness warning"
                    />
                  ) : null}
                  {isFailed ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-danger" title="Failed" />
                  ) : null}
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  <span className="text-[10px] text-subtle">
                    {m.score ? m.score.toFixed(1) : "man"}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleReview(idx)}
                    title={`Review: ${nextStatusLabel(m.review)} (click to cycle)`}
                    className={cn(
                      "rounded p-0.5 transition-colors",
                      m.review === "approved"
                        ? "text-ok"
                        : m.review === "flagged"
                          ? "text-warn"
                          : "text-subtle/50 hover:text-muted",
                    )}
                  >
                    {m.review === "flagged" ? (
                      <Flag className="size-3" />
                    ) : (
                      <Check className="size-3" />
                    )}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="mt-2.5 flex gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          className="flex-1"
          onClick={onAdd}
          disabled={busy}
        >
          <Plus className="size-3.5" /> Add
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="flex-1"
          onClick={onRemove}
          disabled={busy || !markers.length}
        >
          <Trash2 className="size-3.5" /> Remove
        </Button>
      </div>
    </Panel>
  );
}
