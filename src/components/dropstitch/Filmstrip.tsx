import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  CadenceCell,
  FilmstripFilter,
  FilmstripSize,
  FrameQaInfo,
  JumpMarker,
  SceneCut,
} from "@/lib/dropstitch/types";

const HEIGHT_FOR_SIZE: Record<FilmstripSize, { wide: number; tall: number }> = {
  s: { wide: 52, tall: 66 },
  m: { wide: 72, tall: 88 },
  l: { wide: 96, tall: 112 },
};

export function Filmstrip({
  filmRef,
  thumbSrc,
  width,
  height,
  markers,
  sceneCuts,
  cadenceCells,
  frameQa,
  repairedSet,
  selectedAfter,
  scrub,
  playhead,
  playing = false,
  jumpSeq = 0,
  size,
  onSize,
  onPick,
  onSeek,
}: {
  filmRef: RefObject<HTMLDivElement | null>;
  thumbSrc: string[];
  width: number;
  height: number;
  markers: JumpMarker[];
  sceneCuts: SceneCut[];
  cadenceCells: CadenceCell[];
  frameQa: Map<number, FrameQaInfo>;
  repairedSet: Set<number>;
  selectedAfter: number | null;
  scrub: { from: number; to: number } | null;
  playhead: number | null;
  playing?: boolean;
  jumpSeq?: number;
  size: FilmstripSize;
  onSize: (s: FilmstripSize) => void;
  onPick: (frameIndex: number) => void;
  onSeek: (frameIndex: number) => void;
}) {
  const [filter, setFilter] = useState<FilmstripFilter>("all");
  const lastJumpSeqRef = useRef(jumpSeq);
  const lastScrubKeyRef = useRef<string | null>(null);

  // Horizontal scroll via vertical mouse wheel over filmstrip
  useEffect(() => {
    const el = filmRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [filmRef]);

  const { freezeSet, dropSet, cadenceSet, cutSet, cellSlotSet, warningCount } = useMemo(() => {
    const fSet = new Set<number>();
    const dSet = new Set<number>();
    const cSet = new Set<number>();
    for (const m of markers) {
      if (m.kind === "freeze") fSet.add(m.afterIndex);
      else if (m.kind === "cadence") cSet.add(m.afterIndex);
      else dSet.add(m.afterIndex);
    }
    const cuts = new Set(sceneCuts.map((c) => c.afterIndex));
    const slots = new Set<number>();
    for (const cell of cadenceCells) {
      for (const s of cell.slots) slots.add(s.outIndex);
    }
    let warn = 0;
    for (const q of frameQa.values()) if (q.softWarning) warn++;
    return {
      freezeSet: fSet,
      dropSet: dSet,
      cadenceSet: cSet,
      cutSet: cuts,
      cellSlotSet: slots,
      warningCount: warn,
    };
  }, [markers, sceneCuts, cadenceCells, frameQa]);

  const aspect = Math.max(0.56, Math.min(2.4, (width || 16) / Math.max(1, height || 9)));
  const hCfg = HEIGHT_FOR_SIZE[size];
  const imgH = aspect < 0.9 ? hCfg.tall : hCfg.wide;
  const cardW = Math.max(46, Math.min(186, Math.round(imgH * aspect)));

  const visibleIndices = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < thumbSrc.length; i++) {
      if (filter === "marked") {
        if (freezeSet.has(i) || cadenceSet.has(i) || dropSet.has(i) || cutSet.has(i)) out.push(i);
      } else if (filter === "warnings") {
        if (frameQa.get(i)?.softWarning) out.push(i);
      } else {
        out.push(i);
      }
    }
    return out;
  }, [thumbSrc.length, filter, freezeSet, cadenceSet, dropSet, cutSet, frameQa]);

  // Ensure explicit timeline jumps / range selections are visible even if a filter was active
  useEffect(() => {
    if (jumpSeq === lastJumpSeqRef.current) return;
    lastJumpSeqRef.current = jumpSeq;
    if (filter === "all") return;
    const target = scrub ? Math.min(scrub.from, scrub.to) : playhead;
    if (target == null) return;
    if (!visibleIndices.includes(target)) {
      setFilter("all");
    }
  }, [jumpSeq, filter, scrub, playhead, visibleIndices]);

  // Horizontally scroll filmstrip (without ever jerking vertical page scroll) to keep clicked frame or selected range centered
  useEffect(() => {
    const container = filmRef.current;
    if (!container || !thumbSrc.length) return;

    const scrollToFrame = (frameIdx: number, mode: "center" | "keep-in-view", smooth: boolean) => {
      const card = container.querySelector<HTMLElement>(`[data-frame="${frameIdx}"]`);
      if (!card) return;
      const cRect = container.getBoundingClientRect();
      const kRect = card.getBoundingClientRect();
      const cardLeftInScroll = kRect.left - cRect.left + container.scrollLeft;
      const cardRightInScroll = cardLeftInScroll + kRect.width;

      if (mode === "keep-in-view") {
        const pad = 24;
        if (cardLeftInScroll < container.scrollLeft + pad) {
          container.scrollLeft = Math.max(0, cardLeftInScroll - pad);
        } else if (cardRightInScroll > container.scrollLeft + container.clientWidth - pad) {
          container.scrollLeft = cardRightInScroll - container.clientWidth + pad;
        }
        return;
      }

      const targetLeft = Math.max(
        0,
        cardLeftInScroll + kRect.width / 2 - container.clientWidth / 2,
      );
      if (Math.abs(targetLeft - container.scrollLeft) < 2) return;
      container.scrollTo({ left: targetLeft, behavior: smooth ? "smooth" : "auto" });
    };

    const scrubKey = scrub ? `${scrub.from}:${scrub.to}` : null;
    const scrubChanged = scrubKey !== lastScrubKeyRef.current;
    lastScrubKeyRef.current = scrubKey;

    if (scrub != null && !playing && scrubChanged) {
      const lo = Math.min(scrub.from, scrub.to);
      const hi = Math.max(scrub.from, scrub.to);
      const firstCard = container.querySelector<HTMLElement>(`[data-frame="${lo}"]`);
      const lastCard = container.querySelector<HTMLElement>(`[data-frame="${hi}"]`);
      if (firstCard && lastCard) {
        const cRect = container.getBoundingClientRect();
        const fLeft = firstCard.getBoundingClientRect().left - cRect.left + container.scrollLeft;
        const lRight = lastCard.getBoundingClientRect().right - cRect.left + container.scrollLeft;
        const rangeW = lRight - fLeft;
        if (rangeW <= container.clientWidth - 24) {
          const targetLeft = Math.max(0, (fLeft + lRight) / 2 - container.clientWidth / 2);
          container.scrollTo({ left: targetLeft, behavior: "auto" });
        } else {
          // Wide selection: keep the actively dragged endpoint visible
          scrollToFrame(scrub.to, "keep-in-view", false);
        }
        return;
      }
      scrollToFrame(scrub.to, "center", false);
      return;
    }

    const focusFrame = playhead ?? selectedAfter;
    if (focusFrame == null) return;
    scrollToFrame(focusFrame, playing ? "keep-in-view" : "center", !playing);
  }, [filmRef, playhead, selectedAfter, scrub, playing, filter, thumbSrc.length, jumpSeq]);

  const rangeBounds = scrub
    ? { lo: Math.min(scrub.from, scrub.to), hi: Math.max(scrub.from, scrub.to) }
    : null;

  return (
    <div className="mt-3">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-surface p-0.5 font-mono text-[10px]">
            {(
              [
                ["all", `All (${thumbSrc.length})`],
                ["marked", `Marked (${markers.length})`],
                ["warnings", `Warnings (${warningCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={cn(
                  "rounded px-2 py-0.5 transition-colors",
                  filter === id ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {rangeBounds ? (
            <span className="rounded-[var(--radius-sm)] border border-ok/40 bg-ok/10 px-2 py-0.5 text-xs font-medium text-ok tabular-nums">
              Selected f{rangeBounds.lo}–f{rangeBounds.hi} ({rangeBounds.hi - rangeBounds.lo + 1}f)
            </span>
          ) : playhead != null ? (
            <span className="rounded-[var(--radius-sm)] border border-border-strong bg-surface px-2 py-0.5 text-xs font-medium text-fg tabular-nums">
              Frame f{playhead}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden font-mono text-[10px] text-subtle sm:inline">
            Click mark · Alt/Right-click seek · Wheel scroll
          </span>
          <div className="flex items-center rounded-[var(--radius-sm)] border border-border bg-surface p-0.5 font-mono text-[10px]">
            {(["s", "m", "l"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSize(s)}
                className={cn(
                  "rounded px-1.5 py-0.5 uppercase",
                  size === s ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                )}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        ref={filmRef}
        className="flex gap-1.5 overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface p-2"
      >
        {visibleIndices.length === 0 ? (
          <p className="w-full py-4 text-center font-mono text-xs text-subtle">
            No frames match this filter.
          </p>
        ) : (
          visibleIndices.map((i) => {
            const src = thumbSrc[i]!;
            const freezeHere = freezeSet.has(i);
            const cadenceHere = cadenceSet.has(i);
            const dropHere = dropSet.has(i);
            const marked = freezeHere || cadenceHere || dropHere;
            const cutHere = cutSet.has(i);
            const inCell = cellSlotSet.has(i);
            const isRepaired = repairedSet.has(i);
            const qa = frameQa.get(i);
            const sel = selectedAfter === i;
            const inRange =
              rangeBounds != null && i >= rangeBounds.lo && i <= rangeBounds.hi;
            const isRangeStart = rangeBounds != null && rangeBounds.lo < rangeBounds.hi && i === rangeBounds.lo;
            const isRangeEnd = rangeBounds != null && rangeBounds.lo < rangeBounds.hi && i === rangeBounds.hi;
            const atHead = playhead === i;

            const badgeText = freezeHere ? "F" : cadenceHere ? "C" : "M";
            const badgeBg = freezeHere
              ? "bg-freeze text-white"
              : cadenceHere
                ? "bg-fg text-accent-fg"
                : "bg-danger text-white";
            const borderColor = atHead
              ? "border-fg ring-2 ring-fg/50 z-10"
              : inRange
                ? "border-ok ring-2 ring-ok/35"
                : sel
                  ? "border-ok ring-2 ring-ok/45"
                  : marked
                    ? freezeHere
                      ? "border-freeze"
                      : cadenceHere
                        ? "border-fg/60"
                        : "border-danger"
                    : cutHere
                      ? "border-fg/50"
                      : inCell
                        ? "border-border-strong"
                        : "border-border";

            return (
              <button
                key={i}
                type="button"
                data-frame={i}
                style={{ width: cardW }}
                title={`Frame ${i}${atHead ? " (active playhead)" : ""}${inRange ? " (in selected range)" : ""}${marked ? " (marked)" : ""}${isRepaired ? " · repaired" : ""}${
                  qa ? ` · sharp ${qa.sharpRatio.toFixed(2)}×` : ""
                } — click toggle mark, Alt/right-click seek`}
                onClick={(e) => {
                  if (e.altKey) onSeek(i);
                  else onPick(i);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onSeek(i);
                }}
                className={cn(
                  "relative flex shrink-0 flex-col overflow-hidden rounded-[7px] border-2 bg-bg transition-[border-color,box-shadow] duration-150",
                  borderColor,
                )}
              >
                <div className="relative w-full overflow-hidden bg-bg" style={{ height: imgH }}>
                  <img src={src} alt="" className="block h-full w-full object-cover" />
                  {inRange ? (
                    <>
                      <span className="pointer-events-none absolute inset-0 bg-ok/15" />
                      <span className="absolute inset-x-0 top-0 h-1 bg-ok" />
                    </>
                  ) : null}
                  {atHead ? (
                    <span className="absolute inset-x-0 top-0 h-1 bg-fg" />
                  ) : null}
                  {isRangeStart ? (
                    <span className="absolute bottom-1 left-1 rounded-sm bg-ok px-1 text-[9px] font-semibold text-white shadow">
                      IN
                    </span>
                  ) : isRangeEnd ? (
                    <span className="absolute bottom-1 right-1 rounded-sm bg-ok px-1 text-[9px] font-semibold text-white shadow">
                      OUT
                    </span>
                  ) : null}
                  {marked ? (
                    <span
                      className={cn(
                        "absolute left-1 top-1 rounded-sm px-1 text-[9px] font-semibold shadow",
                        badgeBg,
                      )}
                    >
                      {badgeText}
                    </span>
                  ) : null}
                  {qa?.softWarning ? (
                    <span
                      className="absolute right-1 top-1 rounded-sm bg-danger px-1 text-[9px] font-semibold text-white shadow"
                      title={`Softness warning (${qa.sharpRatio.toFixed(2)}×)`}
                    >
                      {qa.sharpRatio.toFixed(2)}×
                    </span>
                  ) : isRepaired ? (
                    <span
                      className="absolute right-1 top-1 inline-flex items-center gap-0.5 rounded-sm bg-ok px-1 text-[9px] font-semibold text-white shadow"
                      title={
                        qa
                          ? `Repaired · sharp ${qa.sharpRatio.toFixed(2)}×${typeof qa.ssim === "number" ? ` · SSIM ${qa.ssim.toFixed(2)}` : ""}`
                          : "Repaired"
                      }
                    >
                      <Check className="size-2.5 stroke-[3]" />
                      {qa && size !== "s" ? `${qa.sharpRatio.toFixed(2)}×` : null}
                    </span>
                  ) : cutHere ? (
                    <span className="absolute right-1 top-1 rounded-sm bg-fg px-1 text-[9px] font-semibold text-accent-fg">
                      CUT
                    </span>
                  ) : null}
                </div>
                <span
                  className={cn(
                    "block w-full px-1 py-0.5 text-center text-[11px] font-medium leading-tight tabular-nums",
                    atHead
                      ? "bg-fg text-accent-fg"
                      : sel
                        ? "bg-ok text-white"
                        : marked
                          ? badgeBg
                          : inRange
                            ? "bg-ok/15 text-ok"
                            : "bg-surface-2 text-muted",
                  )}
                >
                  {i}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
