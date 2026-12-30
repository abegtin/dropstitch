import { useEffect, useRef, useState } from "react";
import { Columns2, Film, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WorkspaceMode } from "@/lib/dropstitch/types";

const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm|mkv|avi)$/i;

export function isVideoFile(file: Pick<File, "name" | "type">): boolean {
  if (file.type && file.type.startsWith("video/")) return true;
  return VIDEO_EXT_RE.test(file.name);
}

export function extractVideoFiles(dt: DataTransfer | null): File[] {
  if (!dt?.files?.length) return [];
  return Array.from(dt.files).filter(isVideoFile);
}

export function GlobalDropOverlay({
  workspace,
  hasActiveClip,
  disabled,
  onDropRepair,
  onDropComparePair,
  onDropCompareSlot,
  onInvalidDrop,
}: {
  workspace: WorkspaceMode;
  hasActiveClip: boolean;
  disabled?: boolean;
  onDropRepair: (file: File) => void;
  onDropComparePair: (fileA: File, fileB: File) => void;
  onDropCompareSlot: (slot: "a" | "b", file: File) => void;
  onInvalidDrop: (msg: string) => void;
}) {
  const [active, setActive] = useState(false);
  const [itemCount, setItemCount] = useState(1);
  const [hoverZone, setHoverZone] = useState<"left" | "right">("left");
  const depthRef = useRef(0);

  useEffect(() => {
    const hasFiles = (e: DragEvent) => {
      const types = e.dataTransfer?.types;
      return Boolean(types && Array.from(types).includes("Files"));
    };

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depthRef.current += 1;
      setItemCount(e.dataTransfer?.items?.length ?? 1);
      setActive(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = disabled ? "none" : "copy";
      const ratio = e.clientX / Math.max(1, window.innerWidth);
      setHoverZone(ratio < 0.5 ? "left" : "right");
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depthRef.current = Math.max(0, depthRef.current - 1);
      if (depthRef.current === 0) setActive(false);
    };

    // Capture phase guarantees the overlay always closes and never double-fires with child drop handlers.
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depthRef.current = 0;
      setActive(false);
      if (disabled) return;

      const videos = extractVideoFiles(e.dataTransfer);
      if (videos.length === 0) {
        const first = e.dataTransfer?.files?.[0];
        onInvalidDrop(
          first
            ? `“${first.name}” is not a supported video file. Drop MP4, MOV (ProRes), or WebM.`
            : "Drop an MP4, MOV (ProRes), or WebM video file.",
        );
        return;
      }

      if (videos.length >= 2) {
        onDropComparePair(videos[0]!, videos[1]!);
        return;
      }

      const file = videos[0]!;
      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const explicitSlot = targetEl?.closest<HTMLElement>("[data-drop-slot]")?.dataset.dropSlot;
      if (explicitSlot === "a" || explicitSlot === "b") {
        onDropCompareSlot(explicitSlot, file);
        return;
      }

      const ratio = e.clientX / Math.max(1, window.innerWidth);
      const side = ratio < 0.5 ? "left" : "right";

      if (workspace === "compare") {
        onDropCompareSlot(side === "left" ? "a" : "b", file);
      } else if (hasActiveClip && side === "right") {
        onDropCompareSlot("b", file);
      } else {
        onDropRepair(file);
      }
    };

    const resetOverlay = () => {
      depthRef.current = 0;
      setActive(false);
    };

    window.addEventListener("dragenter", onDragEnter, true);
    window.addEventListener("dragover", onDragOver, true);
    window.addEventListener("dragleave", onDragLeave, true);
    window.addEventListener("drop", onDrop, true);
    window.addEventListener("blur", resetOverlay);
    return () => {
      window.removeEventListener("dragenter", onDragEnter, true);
      window.removeEventListener("dragover", onDragOver, true);
      window.removeEventListener("dragleave", onDragLeave, true);
      window.removeEventListener("drop", onDrop, true);
      window.removeEventListener("blur", resetOverlay);
    };
  }, [
    workspace,
    hasActiveClip,
    disabled,
    onDropRepair,
    onDropComparePair,
    onDropCompareSlot,
    onInvalidDrop,
  ]);

  if (!active || disabled) return null;

  const isMulti = itemCount >= 2;
  const splitMode = !isMulti && (workspace === "compare" || hasActiveClip);

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--ds-scrim)] p-6 backdrop-blur-[6px]">
      {isMulti ? (
        <div className="w-full max-w-2xl rounded-[var(--radius-xl)] border border-border-strong bg-surface p-3 shadow-[var(--ds-modal-shadow)]">
          <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-ok/60 bg-bg/60 px-8 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-[12px] border border-border-strong bg-surface text-ok">
              <Columns2 className="size-5" />
            </span>
            <p className="mt-4 text-lg font-semibold tracking-[-0.02em] text-fg">
              Drop {itemCount} clips to compare side-by-side
            </p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">
              Instant split-screen wipe, flip, and frame stepping — 100% local in your browser.
            </p>
          </div>
        </div>
      ) : splitMode ? (
        <div className="grid w-full max-w-3xl grid-cols-2 gap-4">
          <div
            className={cn(
              "rounded-[var(--radius-xl)] border bg-surface p-2.5 shadow-[var(--ds-modal-shadow)] transition-all",
              hoverZone === "left" ? "border-fg scale-[1.01]" : "border-border-strong opacity-80",
            )}
          >
            <div
              className={cn(
                "flex h-full min-h-[260px] flex-col items-center justify-center rounded-[12px] border border-dashed px-6 py-10 text-center transition-colors",
                hoverZone === "left" ? "border-fg/50 bg-bg" : "border-border bg-bg/40",
              )}
            >
              <span className="flex size-11 items-center justify-center rounded-[11px] border border-border-strong bg-surface text-fg">
                <Film className="size-5" />
              </span>
              <p className="mt-4 text-[15px] font-semibold tracking-[-0.015em] text-fg">
                {workspace === "compare" ? "Drop into Slot A (Left)" : "Open clip in Repair"}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {workspace === "compare"
                  ? "Replaces the left / Before video in Compare"
                  : "Replaces the active clip and runs automatic triage"}
              </p>
            </div>
          </div>

          <div
            className={cn(
              "rounded-[var(--radius-xl)] border bg-surface p-2.5 shadow-[var(--ds-modal-shadow)] transition-all",
              hoverZone === "right" ? "border-ok scale-[1.01]" : "border-border-strong opacity-80",
            )}
          >
            <div
              className={cn(
                "flex h-full min-h-[260px] flex-col items-center justify-center rounded-[12px] border border-dashed px-6 py-10 text-center transition-colors",
                hoverZone === "right" ? "border-ok/60 bg-bg" : "border-border bg-bg/40",
              )}
            >
              <span className="flex size-11 items-center justify-center rounded-[11px] border border-border-strong bg-surface text-ok">
                <Columns2 className="size-5" />
              </span>
              <p className="mt-4 text-[15px] font-semibold tracking-[-0.015em] text-fg">
                {workspace === "compare" ? "Drop into Slot B (Right)" : "Compare with current clip"}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {workspace === "compare"
                  ? "Replaces the right / After video in Compare"
                  : "Opens A/B Wipe Compare alongside your active clip"}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="w-full max-w-2xl rounded-[var(--radius-xl)] border border-border-strong bg-surface p-3 shadow-[var(--ds-modal-shadow)]">
          <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-fg/40 bg-bg/60 px-8 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-[12px] border border-border-strong bg-surface text-fg">
              <Upload className="size-5" />
            </span>
            <p className="mt-4 text-lg font-semibold tracking-[-0.02em] text-fg">
              Drop video to scan and repair
            </p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">
              MP4 (H.264 / HEVC), ProRes (.mov), or WebM · Drop 2 videos at once to open A/B Compare
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
