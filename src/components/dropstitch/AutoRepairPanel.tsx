import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Columns2,
  Download,
  Loader2,
  RotateCcw,
  Square,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { canaryKeyFor, type ComputeCapabilities } from "@/lib/dropstitch/rife";
import { rifeKind } from "@/lib/dropstitch/engine";
import { saveBlobFile } from "@/lib/dropstitch/save-file";
import type {
  ActiveBackend,
  CadenceCell,
  ClipDiagnosis,
  ClipMeta,
  ComputeBackendPref,
  DropRepairStyle,
  JumpMarker,
  ModelLoadProgress,
  PostRepairQa,
  Quality,
  SceneCut,
  TaskMode,
} from "@/lib/dropstitch/types";

export type AutoQualityPreset = "best" | "fast" | "organic" | "custom";

export interface AutoRepairPanelProps {
  meta: ClipMeta;
  diagnosis: ClipDiagnosis | null;
  taskMode: TaskMode;
  markers: JumpMarker[];
  sceneCuts: SceneCut[];
  cadenceCells: CadenceCell[];
  busy: boolean;
  phase: "idle" | "reading" | "ready" | "repairing" | "exporting";
  progress: number;
  status: string;
  etaText: string | null;
  modelLoad: ModelLoadProgress | null;
  caps: ComputeCapabilities | null;
  backendPref: ComputeBackendPref;
  lastBackend: { backend: ActiveBackend; ms: number } | null;
  autoPreset: AutoQualityPreset;
  customQualityLabel?: string;
  onAutoPreset: (preset: Exclude<AutoQualityPreset, "custom">) => void;
  quality: Quality;
  dropStyle: DropRepairStyle;
  onDropStyle: (style: DropRepairStyle) => void;
  hasOutput: boolean;
  settingsChanged: boolean;
  repairedCount: number;
  postRepairQa: PostRepairQa | null;
  download: { url: string; name: string; blob: Blob } | null;
  onFix: () => void;
  onCancel: () => void;
  onClearRepair: () => void;
  onDownloadMp4: () => void;
  onDownloadReviewMp4: () => void;
  onOpenStudio: () => void;
}

function humanDiagnosis(
  diagnosis: ClipDiagnosis | null,
  taskMode: TaskMode,
  markers: JumpMarker[],
  cadenceCells: CadenceCell[],
): {
  title: string;
  subtitle: string;
  actionable: boolean;
} {
  if (diagnosis?.telemetry?.limitedAnimation && markers.length === 0) {
    return {
      title: "Stylized animation detected",
      subtitle:
        "Intentional held frames (2s/3s) were preserved automatically so animation timing stays crisp.",
      actionable: false,
    };
  }

  if (taskMode === "cadence" && cadenceCells.length > 0) {
    const n = cadenceCells.length;
    return {
      title: `${n} rhythmic stutter${n === 1 ? "" : "s"} found`,
      subtitle:
        "Motion will be smoothed without changing clip length or audio sync.",
      actionable: true,
    };
  }

  const freezeN = markers.filter((m) => m.kind === "freeze").length;
  const dropN = markers.filter((m) => m.kind !== "freeze").length;

  if (freezeN > 0 && dropN > 0) {
    return {
      title: `${freezeN} frozen frame${freezeN === 1 ? "" : "s"} and ${dropN} skip${dropN === 1 ? "" : "s"} found`,
      subtitle: "Rebuilds stuck holds first, then repairs the remaining skipped jumps.",
      actionable: true,
    };
  }

  if (freezeN > 0) {
    const runs = diagnosis?.counts.freezeRuns ?? 1;
    return {
      title: `${runs} frozen hold${runs === 1 ? "" : "s"} (${freezeN} frame${freezeN === 1 ? "" : "s"}) found`,
      subtitle:
        "Rebuilds missing motion inside stuck frames while keeping exact length and audio.",
      actionable: true,
    };
  }

  if (dropN > 0) {
    return {
      title: `${dropN} skipped frame${dropN === 1 ? "" : "s"} found`,
      subtitle:
        "Only the broken transitions are rebuilt — every clean frame stays untouched.",
      actionable: true,
    };
  }

  return {
    title: "Video already looks smooth",
    subtitle:
      "No obvious freezes or stutters were found automatically. Switch to Studio if you want to lower sensitivity or mark frames manually.",
    actionable: false,
  };
}

function engineShortLabel(
  caps: ComputeCapabilities | null,
  last: { backend: ActiveBackend; ms: number } | null,
  quality: Quality,
  backendPref: ComputeBackendPref,
) {
  if (last) {
    const name =
      last.backend === "webgpu"
        ? "WebGPU"
        : last.backend === "dis"
          ? "Optical flow"
          : "Local CPU";
    const dur = last.ms >= 1000 ? `${(last.ms / 1000).toFixed(1)}s/f` : `${last.ms} ms/f`;
    return `${name} · ${dur}`;
  }
  if (!caps) return "Checking hardware…";
  const kind = rifeKind(quality);
  if (!kind) return "Optical flow";
  if (backendPref === "wasm-st") return "Local CPU (1T)";
  if (backendPref === "wasm-mt") {
    return caps.wasmThreaded ? `Local CPU (${caps.threads}T)` : "Local CPU";
  }
  if (backendPref === "webgpu" && caps.webgpu) return "WebGPU";
  if (caps.webgpu) {
    const st = caps.webgpuCanary?.[canaryKeyFor(caps.adapterInfo, kind)];
    if (st === "verified") return "WebGPU verified";
    if (st === "failed") return `Local CPU (${caps.threads}T)`;
    return "Auto GPU / CPU";
  }
  return caps.wasmThreaded ? `Local CPU (${caps.threads}T)` : "Local CPU";
}

export function AutoRepairPanel(p: AutoRepairPanelProps) {
  const summary = humanDiagnosis(p.diagnosis, p.taskMode, p.markers, p.cadenceCells);
  const hasDrops =
    (p.taskMode === "drops" || p.taskMode === "both") &&
    p.markers.some((m) => m.kind !== "freeze");

  const qaVerdict = p.postRepairQa?.verdict;
  const qaHasCaution =
    qaVerdict === "warning" ||
    Boolean(p.postRepairQa?.gatedCount) ||
    Boolean(p.postRepairQa?.ghostCount);

  return (
    <aside className="flex h-full min-h-0 flex-col border-t border-border bg-surface lg:border-l lg:border-t-0">
      {/* Scrollable clean body — breathing room, zero nested card clutter */}
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-fg">
            {summary.title}
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
            {summary.subtitle}
            {p.sceneCuts.length > 0
              ? ` ${p.sceneCuts.length} scene cut${p.sceneCuts.length === 1 ? "" : "s"} protected.`
              : ""}
          </p>

          {p.hasOutput && !p.busy && !p.settingsChanged ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                {qaHasCaution ? (
                  <AlertTriangle className="size-3.5 text-fg" />
                ) : (
                  <CheckCircle2 className="size-3.5 text-ok" />
                )}
                Status{" "}
                <strong className={cn("font-semibold", qaHasCaution ? "text-fg" : "text-ok")}>
                  {qaHasCaution ? "Check flagged spot" : "Clean"}
                </strong>
              </span>
              <span>
                Rebuilt{" "}
                <strong className="font-semibold text-fg">
                  {p.repairedCount} frame{p.repairedCount === 1 ? "" : "s"}
                </strong>
              </span>
            </div>
          ) : null}
        </div>

        {summary.actionable ? (
          <>
            <div className="h-px bg-border" />

            <div>
              <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                <p className="font-medium text-subtle">Quality</p>
                {p.autoPreset === "custom" && p.customQualityLabel ? (
                  <span className="font-medium text-fg">Studio: {p.customQualityLabel}</span>
                ) : null}
              </div>
              <div className="space-y-1.5" role="radiogroup" aria-label="Quality profile">
                {(
                  [
                    ["best", "Best quality", "Sharpest motion and fine detail", "RIFE 4.26"],
                    ["fast", "Fast preview", "Quick 480p test (~3× faster)", "Lite"],
                    ["organic", "Complex textures", "Grass, water, and dense foliage", "AMT-S"],
                  ] as const
                ).map(([id, label, desc, tag]) => {
                  const active = p.autoPreset === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={p.busy}
                      onClick={() => p.onAutoPreset(id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-[9px] border px-3 py-2.5 text-left transition-colors disabled:opacity-45",
                        active
                          ? "border-fg/40 bg-surface-2/80 text-fg ring-1 ring-fg/15"
                          : "border-border bg-transparent text-muted hover:border-border-strong hover:bg-bg/70 hover:text-fg",
                      )}
                    >
                      <span className="flex min-w-0 items-start gap-2.5">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors",
                            active ? "border-fg bg-fg" : "border-border-strong bg-transparent",
                          )}
                        >
                          {active ? <span className="size-1.5 rounded-full bg-accent-fg" /> : null}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13.5px] font-medium text-fg">{label}</span>
                          <span className="mt-0.5 block text-xs text-subtle">{desc}</span>
                        </span>
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-xs",
                          active ? "font-medium text-fg" : "text-muted",
                        )}
                      >
                        {tag}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {hasDrops ? (
              <>
                <div className="h-px bg-border" />
                <div>
                  <p className="mb-2 text-xs font-medium text-subtle">Length and audio</p>
                  <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Length and audio">
                    {(
                      [
                        ["seam", "Keep length", "Locks audio & duration"],
                        ["insert", "Insert frames", "Adds missing frame"],
                      ] as const
                    ).map(([id, label, desc]) => {
                      const active = p.dropStyle === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={p.busy}
                          onClick={() => p.onDropStyle(id)}
                          className={cn(
                            "rounded-[9px] border px-3 py-2.5 text-left transition-colors disabled:opacity-45",
                            active
                              ? "border-fg/40 bg-surface-2/80 ring-1 ring-fg/15"
                              : "border-border bg-transparent hover:border-border-strong hover:bg-bg/60",
                          )}
                        >
                          <span className="flex items-center justify-between gap-1.5">
                            <span className="text-[13px] font-medium text-fg">{label}</span>
                            <span
                              aria-hidden="true"
                              className={cn(
                                "flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                active ? "border-fg bg-fg" : "border-border-strong bg-transparent",
                              )}
                            >
                              {active ? <span className="size-1.5 rounded-full bg-accent-fg" /> : null}
                            </span>
                          </span>
                          <p className="mt-1 text-[11px] text-subtle">{desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : null}
          </>
        ) : null}

        {p.hasOutput && !p.busy && !p.settingsChanged ? (
          <div className="rounded-[10px] border border-border bg-bg p-3.5">
            <p className="text-xs font-medium text-fg">Saved you a re-render?</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Follow{" "}
              <a
                href="https://x.com/begtinOji"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
              >
                @begtinOji
              </a>{" "}
              on X for more AI VFX tools and custom creative pipelines — open for studio
              collaborations.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs">
              <a
                href="https://x.com/begtinOji"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-fg hover:underline"
              >
                Follow on X
                <ArrowUpRight className="size-3.5" />
              </a>
              <a
                href="https://t.me/begtinoji"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-muted transition-colors hover:text-fg"
              >
                Telegram
                <ArrowUpRight className="size-3.5" />
              </a>
            </div>
          </div>
        ) : null}

        {p.modelLoad ? (
          <div className="rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-xs text-muted">
            {p.modelLoad.stage === "download"
              ? `Downloading local model${
                  p.modelLoad.loaded
                    ? ` · ${(p.modelLoad.loaded / 1e6).toFixed(1)}${
                        p.modelLoad.total ? ` / ${(p.modelLoad.total / 1e6).toFixed(1)}` : ""
                      } MB`
                    : "…"
                }`
              : "Preparing local engine…"}
          </div>
        ) : null}
      </div>

      {/* Pinned bottom action dock */}
      <div className="space-y-2.5 border-t border-border bg-[var(--ds-well)] p-4 sm:p-5">
        {p.phase === "repairing" ? (
          <>
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="truncate">{p.status || "Rebuilding frames…"}</span>
              {p.etaText ? <span className="shrink-0 font-medium text-fg">{p.etaText}</span> : null}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full bg-fg transition-[width] duration-200"
                style={{ width: `${Math.round(p.progress * 100)}%` }}
              />
            </div>
            <Button className="w-full" variant="secondary" onClick={p.onCancel}>
              <Square className="size-3.5" />
              Cancel
            </Button>
          </>
        ) : !p.hasOutput || p.settingsChanged ? (
          <>
            <div className="flex items-center justify-between text-xs text-subtle">
              <span>{engineShortLabel(p.caps, p.lastBackend, p.quality, p.backendPref)}</span>
              <span>100% local</span>
            </div>
            <Button
              className="w-full"
              size="lg"
              disabled={p.busy || !summary.actionable}
              onClick={p.onFix}
            >
              <Wand2 className="size-4" />
              {p.hasOutput && p.settingsChanged ? "Re-fix from original" : "Fix video"}
            </Button>
          </>
        ) : (
          <>
            {p.phase === "exporting" ? (
              <div className="space-y-1.5">
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div
                    className="h-full bg-fg transition-[width] duration-200"
                    style={{ width: `${Math.round(p.progress * 100)}%` }}
                  />
                </div>
                <p className="text-xs text-muted">{p.status || "Encoding MP4…"}</p>
              </div>
            ) : null}

            <Button className="w-full" size="lg" disabled={p.busy} onClick={p.onDownloadMp4}>
              {p.phase === "exporting" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              Download fixed MP4
            </Button>

            <Button
              className="w-full"
              variant="secondary"
              disabled={p.busy}
              onClick={p.onDownloadReviewMp4}
            >
              <Columns2 className="size-3.5" />
              Download Before / After (0.5×)
            </Button>

            {p.download ? (
              <button
                type="button"
                onClick={() => saveBlobFile(p.download!.url, p.download!.name)}
                className="w-full truncate rounded-[var(--radius-sm)] border border-border bg-surface px-2.5 py-1.5 text-center text-xs font-medium text-ok hover:border-border-strong"
              >
                Save again: {p.download.name}
              </button>
            ) : null}

            <button
              type="button"
              disabled={p.busy}
              onClick={p.onClearRepair}
              className="inline-flex w-full items-center justify-center gap-1 pt-0.5 text-xs text-subtle hover:text-fg disabled:opacity-40"
            >
              <RotateCcw className="size-3" />
              Reset to original
            </button>
          </>
        )}

        {/* Clear Studio escape hatch */}
        <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
          <span>Need manual frame control?</span>
          <button
            type="button"
            onClick={p.onOpenStudio}
            className="inline-flex items-center gap-1 font-medium text-fg hover:underline"
          >
            Open Studio
            <ArrowRight className="size-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
