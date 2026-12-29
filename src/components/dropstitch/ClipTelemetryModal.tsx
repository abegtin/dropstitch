import { useEffect, useRef } from "react";
import { Activity, AlertTriangle, CheckCircle2, Film, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { durationLabel, smpteTimecode } from "@/lib/dropstitch/format";
import type { ClipDiagnosis, ClipMeta, SceneCut } from "@/lib/dropstitch/types";

export function ClipTelemetryModal({
  meta,
  diagnosis,
  sceneCuts,
  onJumpFrame,
  onClose,
}: {
  meta: ClipMeta;
  diagnosis: ClipDiagnosis | null;
  sceneCuts: SceneCut[];
  onJumpFrame: (frame: number) => void;
  onClose: () => void;
}) {
  const tel = diagnosis?.telemetry;
  const aspect = (meta.width / Math.max(1, meta.height)).toFixed(2);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const flickerLabel =
    tel?.flicker.severity === "strong"
      ? "Strong"
      : tel?.flicker.severity === "mild"
        ? "Mild"
        : "Clean";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-[var(--ds-scrim)] p-4 pt-12 backdrop-blur-[4px]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="telemetry-title"
        className="flex max-h-[86dvh] w-full max-w-xl flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border-strong bg-surface shadow-[var(--ds-modal-shadow)] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2
              id="telemetry-title"
              className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.02em] text-fg"
            >
              <Activity className="size-4 text-muted" />
              Clip Telemetry
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted">{meta.name}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close telemetry">
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Technical specs grid */}
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[
              ["Resolution", `${meta.width}×${meta.height} (${aspect}:1)`],
              [
                "Timing",
                `${meta.fps} fps · ${meta.vfr?.isVfr ? `VFR ${meta.vfr.jitterPct.toFixed(0)}%` : "CFR"}`,
              ],
              ["Duration", `${meta.frameCount}f (${durationLabel(meta.frameCount, meta.fps)})`],
              ["Codec", meta.codec || "H.264 / Browser"],
              [
                "Color / Rotation",
                meta.colorSpace?.primaries || meta.rotation
                  ? `${meta.colorSpace?.primaries || "bt709"}${meta.colorSpace?.transfer ? `/${meta.colorSpace.transfer}` : ""}${meta.rotation ? ` · ${meta.rotation}°` : ""}`
                  : "Rec.709 / 0°",
              ],
              ["Median / Peak MAD", tel ? `${tel.medianMotion} / ${tel.peakMotion}` : "—"],
              [
                "Detected cadence",
                tel?.extendedCadence
                  ? `Mod-${tel.extendedCadence.period} (${tel.extendedCadence.confidencePct}%${
                      tel.extendedCadence.phaseShifting ? ", phase-shift" : ""
                    })`
                  : "No periodic lock",
              ],
            ].map(([k, v]) => (
              <div key={k} className="rounded-[var(--radius-sm)] border border-border bg-bg p-2.5">
                <dt className="text-[11px] text-subtle">{k}</dt>
                <dd className="mt-0.5 text-xs font-medium text-fg tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>

          {/* Anomaly diagnostics */}
          {tel ? (
            <div className="space-y-2.5 rounded-[var(--radius-md)] border border-border bg-bg p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Exposure / luma flicker</span>
                <span
                  className={cn(
                    "font-medium tabular-nums",
                    tel.flicker.severity === "strong"
                      ? "text-danger"
                      : tel.flicker.severity === "mild"
                        ? "text-fg"
                        : "text-ok",
                  )}
                >
                  {flickerLabel} (p75 Δ{tel.flicker.score} · peak Δ{tel.flicker.peakDelta})
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Camera motion</span>
                <span className={cn("font-medium", tel.staticCamera ? "text-fg" : "text-ok")}>
                  {tel.staticCamera ? "Locked-off / low motion" : "Active camera motion"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Animation cadence guard</span>
                <span
                  className={cn(
                    "font-medium tabular-nums",
                    tel.limitedAnimation ? "text-fg" : "text-ok",
                  )}
                >
                  {tel.limitedAnimation
                    ? `Stylized 2s–3s (${Math.round((tel.flatness ?? 0) * 100)}% flat)`
                    : `Continuous (${Math.round((tel.flatness ?? 0) * 100)}% flat)`}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Subtle cadence grid</span>
                <span
                  className={cn("font-medium tabular-nums", tel.anovaGrid ? "text-fg" : "text-ok")}
                >
                  {tel.anovaGrid
                    ? `Period ${tel.anovaGrid.period}f · ${Math.round(tel.anovaGrid.amplitude * 100)}% amp (F=${tel.anovaGrid.fStat})`
                    : "None detected"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Black / flash frames</span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 font-medium tabular-nums",
                    tel.blackFrames.length || tel.flashFrames.length ? "text-fg" : "text-ok",
                  )}
                >
                  {tel.blackFrames.length || tel.flashFrames.length ? (
                    <>
                      <AlertTriangle className="size-3.5" />
                      {tel.blackFrames.length} black · {tel.flashFrames.length} flash
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="size-3.5" /> Clean
                    </>
                  )}
                </span>
              </div>

              {tel.blackFrames.length > 0 || tel.flashFrames.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 border-t border-border pt-2.5">
                  {[...tel.blackFrames, ...tel.flashFrames].slice(0, 16).map((a) => (
                    <button
                      key={`${a.kind}-${a.index}`}
                      type="button"
                      onClick={() => {
                        onJumpFrame(a.index);
                        onClose();
                      }}
                      className="rounded-[6px] border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg tabular-nums hover:bg-surface-2"
                    >
                      {a.kind === "black" ? "Black" : "Flash"} f{a.index} (
                      {smpteTimecode(a.index, meta.fps)})
                    </button>
                  ))}
                </div>
              ) : null}

              {sceneCuts.length > 0 ? (
                <div className="border-t border-border pt-2.5">
                  <p className="mb-1.5 flex items-center gap-1.5 text-muted">
                    <Film className="size-3.5 text-subtle" /> Protected scene cuts ({sceneCuts.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {sceneCuts.slice(0, 16).map((c) => (
                      <button
                        key={c.afterIndex}
                        type="button"
                        onClick={() => {
                          onJumpFrame(c.afterIndex);
                          onClose();
                        }}
                        className="rounded-[6px] border border-border-strong bg-surface px-2 py-0.5 text-[11px] font-medium text-fg tabular-nums hover:bg-surface-2"
                      >
                        Cut f{c.afterIndex} · NCC {c.ncc.toFixed(2)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
