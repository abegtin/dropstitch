import { useState } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Columns2,
  Cpu,
  Download,
  FileJson,
  FolderOpen,
  HardDrive,
  Images,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Wand2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/dropstitch/HelpOverlay";
import { ModelSelector } from "@/components/dropstitch/ModelSelector";
import { cn } from "@/lib/utils";
import { saveBlobFile } from "@/lib/dropstitch/save-file";
import { rifeKind } from "@/lib/dropstitch/engine";
import { estimateMp4Output } from "@/lib/dropstitch/format";
import { qualityDisplayName } from "@/lib/dropstitch/model-cache";
import { canaryKeyFor, type ComputeCapabilities } from "@/lib/dropstitch/rife";
import type { SupportedCodecs } from "@/lib/dropstitch/export-mp4";
import type { SequenceFormat } from "@/lib/dropstitch/export-sequence";
import type {
  ActiveBackend,
  BlendStrength,
  CadenceCell,
  CadenceMode,
  ClientReviewLayout,
  ClipMeta,
  ComputeBackendPref,
  DropRepairStyle,
  ExportCodec,
  ExportQuality,
  FreezeMode,
  JumpMarker,
  ModelLoadProgress,
  Quality,
  QualityPresetId,
  RepairMode,
  RepairTake,
  ReviewSpeed,
  ScanPreset,
  SceneCut,
  TaskMode,
} from "@/lib/dropstitch/types";

export type InspectorTab = "scan" | "repair" | "export";

export interface SidebarProps {
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  meta: ClipMeta;
  busy: boolean;
  phase: "idle" | "reading" | "ready" | "repairing" | "exporting";

  // Scan state
  taskMode: TaskMode;
  onTaskMode: (m: TaskMode) => void;
  threshold: number;
  onThreshold: (v: number) => void;
  scanPreset: ScanPreset;
  onScanPreset: (p: ScanPreset) => void;
  cadence: CadenceMode;
  onCadence: (c: CadenceMode) => void;
  customPeriod: number;
  onCustomPeriod: (p: number) => void;
  skipSceneCuts: boolean;
  onSkipSceneCuts: (v: boolean) => void;
  sceneCuts: SceneCut[];
  inferredPeriod: number | null;
  cadenceCells: CadenceCell[];
  cadenceStats: {
    framesToSynthesize: number;
    beforeCv: number;
    afterCv: number;
    beforeMaxRatio: number;
    afterMaxRatio: number;
  } | null;
  onRescan: () => void;
  onOpenTelemetry: () => void;
  onOpenModels?: () => void;

  // Repair state
  freezeMode: FreezeMode;
  onFreezeMode: (m: FreezeMode) => void;
  repairMode: RepairMode;
  onRepairMode: (m: RepairMode) => void;
  dropStyle: DropRepairStyle;
  onDropStyle: (s: DropRepairStyle) => void;
  autoGate: boolean;
  onAutoGate: (v: boolean) => void;
  quality: Quality;
  outputQuality: Quality;
  settingsChanged: boolean;
  onQuality: (q: Quality) => void;
  onClearRepair: () => void;
  onApplyPreset: (preset: QualityPresetId) => void;
  backendPref: ComputeBackendPref;
  onBackendPref: (b: ComputeBackendPref) => void;
  caps: ComputeCapabilities | null;
  lastBackend: { backend: ActiveBackend; ms: number } | null;
  modelLoad: ModelLoadProgress | null;
  etaText: string | null;
  nativeRes: boolean;
  onNativeRes: (v: boolean) => void;
  ensemble: boolean;
  onEnsemble: (v: boolean) => void;
  midCount: number;
  onMidCount: (v: number) => void;
  blackCount: number;
  onBlackCount: (v: number) => void;
  colorMatch: boolean;
  onColorMatch: (v: boolean) => void;
  blendStrength: BlendStrength;
  onBlendStrength: (v: BlendStrength) => void;
  skipAlreadyRepaired: boolean;
  onSkipAlreadyRepaired: (v: boolean) => void;
  markers: JumpMarker[];
  scrub: { from: number; to: number } | null;
  failedCount: number;
  takes: RepairTake[];
  ramEstimateMb: number;
  onCompareTake: (takeId: string) => void;
  onPromoteTake: (takeId: string) => void;
  onRenameTake: (takeId: string, label: string) => void;
  onDeleteTake: (takeId: string) => void;
  onPurgeTakes: () => void;
  canTestOne: boolean;
  onTestOne: () => void;
  onRepair: (opts?: {
    scope?: "auto" | "freezes" | "drops" | "both" | "cadence";
    onlySelection?: boolean;
    onlyFailed?: boolean;
  }) => void;
  onCancelRepair: () => void;
  bgWork: boolean;
  onBgWork: (v: boolean) => void;
  pipOn: boolean;
  onPipOn: (v: boolean) => void;
  wakeLockEnabled: boolean;
  onWakeLockEnabled: (v: boolean) => void;
  chimeOnDone: boolean;
  onChimeOnDone: (v: boolean) => void;
  onResetPrefs: () => void;

  // Export state
  fullRes: boolean;
  onFullRes: (v: boolean) => void;
  exportQuality: ExportQuality;
  onExportQuality: (q: ExportQuality) => void;
  exportCodec: ExportCodec;
  onExportCodec: (c: ExportCodec) => void;
  supportedCodecs: SupportedCodecs | null;
  deband: boolean;
  onDeband: (v: boolean) => void;
  reviewSpeed: ReviewSpeed;
  onReviewSpeed: (s: ReviewSpeed) => void;
  exportFilenameStem: string;
  onExportFilenameStem: (s: string) => void;
  conformFps: number | null;
  onConformFps: (fps: number | null) => void;
  trimToSelection: boolean;
  onTrimToSelection: (v: boolean) => void;
  muteAudio: boolean;
  onMuteAudio: (v: boolean) => void;
  durationLocked: boolean;
  hasOutput: boolean;
  repairedCount: number;
  outFrames: number;
  onExportMp4: () => void;
  onExportClientReview: (layout: ClientReviewLayout) => void;
  onExportSequence: (fmt: SequenceFormat) => void;
  onExportNle: (fmt: "resolve-csv" | "edl" | "xml") => void;
  onCopyQaMarkdown: () => void;
  onDownloadReport: () => void;
  onDownloadLog: () => void;
  onSaveProject: () => void;
  onLoadProject: (file: File) => void;
  onCompareExported: () => void;
  download: { url: string; name: string; blob: Blob } | null;
}

const SELECT_CLASS =
  "mt-1.5 h-9 w-full rounded-[var(--radius-sm)] border border-border-strong bg-bg px-2.5 text-xs text-fg focus:border-fg focus:outline-none disabled:opacity-45";
const SELECT_SM_CLASS =
  "mt-1 h-8 w-full rounded-[var(--radius-sm)] border border-border-strong bg-bg px-2 text-xs text-fg focus:border-fg focus:outline-none disabled:opacity-45";

function backendBadgeLabel(
  caps: ComputeCapabilities | null,
  last: { backend: ActiveBackend; ms: number } | null,
  quality: Quality,
  backendPref: ComputeBackendPref,
) {
  if (last) {
    const name =
      last.backend === "webgpu"
        ? "WebGPU"
        : last.backend === "wasm-mt"
          ? "WASM-MT"
          : last.backend === "wasm-st"
            ? "WASM 1T"
            : "DIS Flow";
    const dur = last.ms >= 1000 ? `${(last.ms / 1000).toFixed(1)}s` : `${last.ms}ms`;
    return `${name} · ${dur}/f`;
  }
  if (!caps) return "Checking engine…";
  const kind = rifeKind(quality);
  if (!kind) return "DIS Flow";
  if (backendPref === "wasm-st") return "CPU 1T";
  if (backendPref === "wasm-mt") return caps.wasmThreaded ? `CPU ${caps.threads}T` : "CPU 1T";
  if (backendPref === "webgpu" && caps.webgpu) return "WebGPU";
  if (caps.webgpu) {
    const st = caps.webgpuCanary?.[canaryKeyFor(caps.adapterInfo, kind)];
    if (st === "verified") return "WebGPU verified";
    if (st === "failed") {
      return caps.wasmThreaded ? `CPU ${caps.threads}T` : "CPU 1T";
    }
    return "WebGPU ready";
  }
  if (caps.wasmThreaded) return `CPU ${caps.threads}T`;
  return "CPU 1T";
}

function SwitchRow({
  label,
  detail,
  checked,
  disabled,
  onChange,
  tone = "fg",
}: {
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  tone?: "fg" | "muted" | "ok";
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <div className="min-w-0">
        <span
          className={cn(
            "block text-[13px] leading-snug",
            tone === "ok" ? "font-medium text-ok" : tone === "muted" ? "text-muted" : "text-fg",
          )}
        >
          {label}
        </span>
        {detail ? <span className="block text-[11px] text-subtle">{detail}</span> : null}
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        ariaLabel={label}
      />
    </div>
  );
}

export function SidebarPanels(p: SidebarProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [editingTakeId, setEditingTakeId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");

  const freezeMarks = p.markers.filter((m) => m.kind === "freeze");
  const dropMarks = p.markers.filter((m) => m.kind !== "freeze");

  const switchingModel = p.hasOutput && p.quality !== p.outputQuality;
  const switchingSettings = p.hasOutput && !switchingModel && p.settingsChanged;

  const repairActionLabel = (() => {
    if (p.phase === "repairing") return "Repairing…";
    if (switchingModel) return `Run ${qualityDisplayName(p.quality)} from original`;
    if (switchingSettings) return "Re-run from original";
    if (p.taskMode === "cadence") {
      const n = p.cadenceCells.length;
      return n ? `Fix ${n} stutter${n === 1 ? "" : "s"}` : "No stutters found";
    }
    if (p.taskMode === "freezes") {
      const n = freezeMarks.length;
      return p.freezeMode === "remove"
        ? `Remove ${n} ${n === 1 ? "copy" : "copies"}`
        : `Fix ${n} freeze${n === 1 ? "" : "s"}`;
    }
    if (p.taskMode === "both") {
      const total = freezeMarks.length + dropMarks.length;
      return `Fix all (${total})`;
    }
    const n = dropMarks.length;
    if (p.repairMode === "black") return `Insert black (${n})`;
    return `Fix ${n} skip${n === 1 ? "" : "s"}`;
  })();

  const canRunRepair =
    !p.busy &&
    (p.taskMode === "cadence" ? p.cadenceCells.length > 0 : p.markers.length > 0);

  const showNeuralControls =
    p.taskMode === "cadence" ||
    (p.taskMode === "drops" && p.repairMode === "midframe") ||
    (p.taskMode === "freezes" && p.freezeMode === "fill") ||
    p.taskMode === "both";

  const isNeural = Boolean(rifeKind(p.quality));

  const effectiveOutFrames =
    p.trimToSelection && p.scrub
      ? Math.max(1, Math.abs(p.scrub.to - p.scrub.from) + 1)
      : p.outFrames;
  const effectiveExportFps = p.conformFps ?? p.meta.fps;
  const est = estimateMp4Output(
    p.fullRes ? p.meta.width : Math.min(1280, p.meta.width),
    p.fullRes ? p.meta.height : Math.min(720, p.meta.height),
    effectiveOutFrames,
    effectiveExportFps,
    p.exportQuality,
  );

  return (
    <aside className="flex flex-col border-t border-border bg-surface lg:sticky lg:top-[52px] lg:h-[calc(100dvh-52px)] lg:border-l lg:border-t-0">
      {/* Pinned Tab Header */}
      <div className="shrink-0 border-b border-border px-4 py-3">
        <div
          className="grid h-8 grid-cols-3 gap-0.5 rounded-[9px] border border-border bg-bg p-[3px]"
          role="tablist"
          aria-label="Inspector sections"
        >
          {(
            [
              ["scan", "Scan", p.markers.length > 0 ? String(p.markers.length) : null],
              ["repair", "Repair", p.repairedCount > 0 ? String(p.repairedCount) : null],
              ["export", "Export", p.hasOutput ? "●" : null],
            ] as const
          ).map(([id, label, badge]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={p.tab === id}
              onClick={() => p.onTab(id)}
              className={cn(
                "flex h-6 items-center justify-center gap-1 rounded-[6px] px-2 text-xs font-medium transition-colors",
                p.tab === id
                  ? "ds-seg-active"
                  : "text-muted hover:text-fg",
              )}
            >
              <span>{label}</span>
              {badge ? (
                <span
                  className={cn(
                    "text-[11px] tabular-nums",
                    id === "export" ? "text-ok" : "text-subtle",
                  )}
                >
                  {badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* TAB 1: SCAN */}
        {p.tab === "scan" ? (
          <div className="space-y-4">
            <label className="block text-xs font-medium text-muted">
              <span className="inline-flex items-center">
                Hitch type
                <Hint text="Skipped frames rebuilds missing poses. Rhythmic stutter smooths mod-4/5 pulsation without changing length. Frozen holds fixes duplicate stuck frames." />
              </span>
              <select
                className={SELECT_CLASS}
                value={p.taskMode}
                disabled={p.busy}
                onChange={(e) => p.onTaskMode(e.target.value as TaskMode)}
              >
                <option value="drops">Skipped frames</option>
                <option value="cadence">Rhythmic stutter (lock length)</option>
                <option value="freezes">Frozen holds</option>
                <option value="both">Freezes + skips</option>
              </select>
            </label>

            <div>
              <div className="flex items-center justify-between text-xs text-muted">
                <span className="inline-flex items-center font-medium">
                  Sensitivity
                  <Hint text="Left catches subtler hitches. Right marks only obvious spikes." />
                </span>
                <span className="text-xs font-medium text-fg tabular-nums">
                  {p.threshold.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={5.5}
                step={0.05}
                value={p.threshold}
                disabled={p.busy}
                onChange={(e) => p.onThreshold(Number(e.target.value))}
                className="mt-2 w-full"
              />
              <div className="mt-0.5 flex justify-between text-[11px] text-subtle">
                <span>More marks</span>
                <span>Fewer</span>
              </div>
            </div>

            <SwitchRow
              label="Ignore hard scene cuts"
              detail={`${p.sceneCuts.length} cut${p.sceneCuts.length === 1 ? "" : "s"} detected`}
              checked={p.skipSceneCuts}
              disabled={p.busy}
              onChange={p.onSkipSceneCuts}
            />

            {p.taskMode === "drops" || p.taskMode === "both" ? (
              <div className="grid grid-cols-2 gap-2.5 border-t border-border pt-3.5">
                <label className="block text-xs font-medium text-muted">
                  Strategy
                  <select
                    className={SELECT_SM_CLASS}
                    value={p.scanPreset}
                    disabled={p.busy}
                    onChange={(e) => p.onScanPreset(e.target.value as ScanPreset)}
                  >
                    <option value="hybrid">Hybrid</option>
                    <option value="cadence">Cadence-first</option>
                    <option value="strict">Strict peaks</option>
                    <option value="vote">Vote 2-of-3</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-muted">
                  Cadence
                  <select
                    className={SELECT_SM_CLASS}
                    value={p.cadence}
                    disabled={p.busy}
                    onChange={(e) => p.onCadence(e.target.value as CadenceMode)}
                  >
                    <option value="auto">Auto (3–48f)</option>
                    <option value="3">Every 3</option>
                    <option value="4">Every 4</option>
                    <option value="5">Every 5</option>
                    <option value="6">Every 6</option>
                    <option value="12">Every 12</option>
                    <option value="24">Every 24</option>
                    <option value="40">Every 40</option>
                    <option value="custom">Custom</option>
                    <option value="off">Off</option>
                  </select>
                </label>

                {p.cadence === "custom" ? (
                  <label className="col-span-2 block text-xs font-medium text-muted">
                    Custom period (frames)
                    <input
                      type="number"
                      min={2}
                      max={120}
                      value={p.customPeriod}
                      className={SELECT_SM_CLASS}
                      onChange={(e) => p.onCustomPeriod(Number(e.target.value))}
                    />
                  </label>
                ) : null}

                <p className="col-span-2 text-xs text-subtle">
                  {p.inferredPeriod
                    ? `Detected rhythm: ~${p.inferredPeriod}f`
                    : "No periodic rhythm locked"}
                </p>
              </div>
            ) : p.taskMode === "cadence" ? (
              <div className="rounded-[var(--radius-sm)] border border-border bg-bg p-3 text-xs leading-relaxed text-muted">
                {p.cadenceCells.length && p.cadenceStats ? (
                  <>
                    <p className="font-medium text-fg tabular-nums">
                      {p.cadenceCells.length} stutter{p.cadenceCells.length === 1 ? "" : "s"} ·{" "}
                      {p.cadenceStats.framesToSynthesize}/{p.meta.frameCount}f rebuilt
                    </p>
                    <p className="mt-1 tabular-nums">
                      Motion smoothness: {p.cadenceStats.beforeCv.toFixed(2)} →{" "}
                      <span className="font-medium text-ok">
                        {p.cadenceStats.afterCv.toFixed(2)}
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] text-subtle">
                      Clean spans stay untouched · length and audio locked.
                    </p>
                  </>
                ) : (
                  <p>No rhythmic stutters at {p.threshold.toFixed(2)}. Lower sensitivity.</p>
                )}
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-subtle">
                Detects duplicate holds and exit jumps. Click any filmstrip frame to toggle marks.
              </p>
            )}

            <div className="flex gap-2 pt-1">
              <Button
                className="flex-1"
                variant="secondary"
                size="sm"
                disabled={p.busy}
                onClick={p.onRescan}
              >
                Re-scan clip
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={p.onOpenTelemetry}
                title="View clip telemetry (flicker, black/flash frames, cadence confidence)"
              >
                <Activity className="size-3.5" />
                Telemetry
              </Button>
            </div>
          </div>
        ) : null}

        {/* TAB 2: REPAIR */}
        {p.tab === "repair" ? (
          <div className="space-y-4">
            {p.taskMode !== "cadence" ? (
              <label className="block text-xs font-medium text-muted">
                Repair method
                {p.taskMode !== "drops" ? (
                  <select
                    className={SELECT_CLASS}
                    value={p.freezeMode}
                    disabled={p.busy}
                    onChange={(e) => p.onFreezeMode(e.target.value as FreezeMode)}
                  >
                    <option value="fill">Fill hold — keep length</option>
                    <option value="remove">Remove duplicates — shorten clip</option>
                  </select>
                ) : (
                  <select
                    className={SELECT_CLASS}
                    value={p.repairMode}
                    disabled={p.busy}
                    onChange={(e) => p.onRepairMode(e.target.value as RepairMode)}
                  >
                    <option value="midframe">Neural / optical-flow midframe</option>
                    <option value="black">Black frames (timing debug)</option>
                  </select>
                )}
              </label>
            ) : null}

            {showNeuralControls ? (
              <>
                {/* Quality Presets */}
                <div className="grid h-8 grid-cols-3 gap-0.5 rounded-[9px] border border-border bg-bg p-[3px] text-[11.5px]">
                  {(
                    [
                      ["draft", "Draft 480p", "Fast 480p preview (RIFE Lite, single pass)"],
                      ["balanced", "Balanced", "Native resolution RIFE 4.26, single pass"],
                      ["master", "Master", "Native resolution RIFE 4.26 + Ensemble pass"],
                    ] as const
                  ).map(([id, label, tip]) => {
                    const active =
                      (id === "draft" && p.quality === "rife" && !p.nativeRes && !p.ensemble) ||
                      (id === "balanced" && p.quality === "rife426" && p.nativeRes && !p.ensemble) ||
                      (id === "master" && p.quality === "rife426" && p.nativeRes && p.ensemble);
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={p.busy}
                        title={tip}
                        onClick={() => p.onApplyPreset(id)}
                        className={cn(
                          "h-6 rounded-[6px] px-1.5 font-medium transition-colors",
                          active
                            ? "bg-surface text-fg shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                            : "text-muted hover:text-fg",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <ModelSelector
                  value={p.quality}
                  disabled={p.busy}
                  onChange={p.onQuality}
                  onOpenModels={p.onOpenModels}
                />

                <div className="space-y-2.5 border-t border-border pt-3.5">
                  <SwitchRow
                    label="Native resolution"
                    checked={p.nativeRes}
                    disabled={p.busy}
                    onChange={p.onNativeRes}
                  />

                  {isNeural ? (
                    <SwitchRow
                      label="Ensemble pass"
                      detail="Bidirectional A→B + B→A blend"
                      checked={p.ensemble}
                      disabled={p.busy}
                      onChange={p.onEnsemble}
                    />
                  ) : null}

                  <SwitchRow
                    label="Skip already repaired"
                    checked={p.skipAlreadyRepaired}
                    disabled={p.busy}
                    onChange={p.onSkipAlreadyRepaired}
                  />

                  {(p.taskMode === "drops" || p.taskMode === "both") &&
                  p.repairMode === "midframe" ? (
                    <label className="block pt-1 text-xs font-medium text-muted">
                      <span className="inline-flex items-center">
                        Drop repair timing
                        <Hint text="Insert adds a brand-new midframe (+1f length). Seam spread redistributes motion across neighboring frames so length and audio stay locked." />
                      </span>
                      <select
                        className={SELECT_SM_CLASS}
                        value={p.dropStyle}
                        disabled={p.busy}
                        onChange={(e) => p.onDropStyle(e.target.value as DropRepairStyle)}
                      >
                        <option value="insert">Insert frame (+1f)</option>
                        <option value="seam">Seam spread (lock length)</option>
                      </select>
                    </label>
                  ) : null}

                  {(p.taskMode === "drops" || p.taskMode === "both") &&
                  p.dropStyle === "insert" ? (
                    <label className="block pt-1 text-xs font-medium text-muted">
                      Midframes per skip
                      <select
                        className={SELECT_SM_CLASS}
                        value={p.midCount}
                        disabled={p.busy}
                        onChange={(e) => p.onMidCount(Number(e.target.value))}
                      >
                        <option value={1}>1 frame — single skip</option>
                        <option value={2}>2 frames — 2-frame gap</option>
                        <option value={3}>3 frames — 3-frame gap</option>
                        <option value={4}>4 frames — large gap</option>
                      </select>
                    </label>
                  ) : null}
                </div>
              </>
            ) : p.taskMode === "freezes" ? (
              <p className="text-xs leading-relaxed text-subtle">
                Deletes marked duplicate copies. Clip shortens — audio muted on export.
              </p>
            ) : (
              <label className="block text-xs font-medium text-muted">
                Black frames per jump: {p.blackCount}
                <input
                  type="range"
                  min={1}
                  max={24}
                  value={p.blackCount}
                  disabled={p.busy}
                  onChange={(e) => p.onBlackCount(Number(e.target.value))}
                  className="mt-2 w-full"
                />
              </label>
            )}

            {/* Saved Render Takes list + RAM estimate */}
            {p.takes.length > 0 || p.ramEstimateMb > 0 ? (
              <div className="border-t border-border pt-3.5">
                <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums">
                    <HardDrive className="size-3 text-subtle" />
                    Takes ({p.takes.length}) · ~{p.ramEstimateMb} MB RAM
                  </span>
                  {p.takes.length > 0 ? (
                    <button
                      type="button"
                      onClick={p.onPurgeTakes}
                      className="text-[11px] text-subtle hover:text-danger"
                    >
                      Purge
                    </button>
                  ) : null}
                </div>
                <div className="space-y-1">
                  {p.takes.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg px-2.5 py-1.5 text-xs"
                    >
                      {editingTakeId === t.id ? (
                        <input
                          type="text"
                          value={editingLabel}
                          autoFocus
                          onChange={(e) => setEditingLabel(e.target.value)}
                          onBlur={() => {
                            if (editingLabel.trim()) p.onRenameTake(t.id, editingLabel.trim());
                            setEditingTakeId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              if (editingLabel.trim()) p.onRenameTake(t.id, editingLabel.trim());
                              setEditingTakeId(null);
                            } else if (e.key === "Escape") {
                              setEditingTakeId(null);
                            }
                          }}
                          className="min-w-0 flex-1 rounded bg-surface px-1.5 py-0.5 text-xs text-fg focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => p.onCompareTake(t.id)}
                          className="min-w-0 flex-1 truncate text-left text-fg hover:text-ok"
                          title="Wipe this Take vs Current"
                        >
                          {t.label}
                          {t.avgSharpRatio != null ? (
                            <span className="ml-1.5 text-[11px] text-subtle tabular-nums">
                              {t.avgSharpRatio.toFixed(2)}×
                            </span>
                          ) : null}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => p.onPromoteTake(t.id)}
                        title="Promote this Take to active output (for export)"
                        className="rounded p-1 text-subtle hover:bg-surface-2 hover:text-ok"
                      >
                        <ArrowUpRight className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTakeId(t.id);
                          setEditingLabel(t.label);
                        }}
                        title="Rename take"
                        className="rounded p-1 text-subtle hover:bg-surface-2 hover:text-fg"
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => p.onDeleteTake(t.id)}
                        className="rounded p-1 text-subtle hover:text-danger"
                        aria-label={`Remove ${t.label}`}
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Progressive disclosure: Advanced options */}
            <div className="border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-medium text-muted hover:text-fg"
              >
                <span>Advanced options</span>
                {advancedOpen ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
              </button>

              {advancedOpen ? (
                <div className="mt-3 space-y-3">
                  {showNeuralControls ? (
                    <>
                      <label className="block text-xs font-medium text-muted">
                        Compute backend
                        <select
                          className={SELECT_SM_CLASS}
                          value={p.backendPref}
                          disabled={p.busy}
                          onChange={(e) => p.onBackendPref(e.target.value as ComputeBackendPref)}
                        >
                          <option value="auto">
                            Auto (
                            {p.caps?.webgpu
                              ? `WebGPU → CPU ${p.caps.threads}T`
                              : p.caps?.wasmThreaded
                                ? `CPU ${p.caps.threads}T SIMD`
                                : "CPU 1T"}
                            )
                          </option>
                          <option
                            value="wasm-mt"
                            disabled={p.caps ? !p.caps.wasmThreaded : false}
                          >
                            CPU multi-thread {p.caps?.wasmThreaded ? `(${p.caps.threads}T)` : ""}
                          </option>
                          <option value="wasm-st">CPU 1-thread (safe fallback)</option>
                          <option value="webgpu" disabled={p.caps ? !p.caps.webgpu : false}>
                            WebGPU {p.caps && !p.caps.webgpu ? "(unavailable)" : "(force GPU)"}
                          </option>
                        </select>
                      </label>

                      <SwitchRow
                        label="Post-Gate warp guard"
                        detail="Auto-rollback bad warps"
                        checked={p.autoGate}
                        disabled={p.busy}
                        onChange={p.onAutoGate}
                        tone="muted"
                      />

                      <label className="block text-xs font-medium text-muted">
                        Temporal blend strength
                        <select
                          className={SELECT_SM_CLASS}
                          value={p.blendStrength}
                          disabled={p.busy}
                          onChange={(e) =>
                            p.onBlendStrength(Number(e.target.value) as BlendStrength)
                          }
                        >
                          <option value={100}>100% — pure synthesized (default)</option>
                          <option value={85}>85% — subtle anchor stabilization</option>
                          <option value={70}>70% — softer blend for occlusions</option>
                        </select>
                      </label>

                      <SwitchRow
                        label="Color match"
                        detail="t-weighted luma & chroma match"
                        checked={p.colorMatch}
                        disabled={p.busy}
                        onChange={p.onColorMatch}
                        tone="muted"
                      />
                    </>
                  ) : null}

                  <SwitchRow
                    label="Prevent laptop sleep"
                    checked={p.wakeLockEnabled}
                    onChange={p.onWakeLockEnabled}
                    tone="muted"
                  />

                  <SwitchRow
                    label="Completion chime"
                    checked={p.chimeOnDone}
                    onChange={p.onChimeOnDone}
                    tone="muted"
                  />

                  <SwitchRow
                    label="Continue in background tab"
                    checked={p.bgWork}
                    onChange={p.onBgWork}
                    tone="muted"
                  />

                  <SwitchRow
                    label="Pop-out progress (PiP)"
                    checked={p.pipOn}
                    onChange={p.onPipOn}
                    tone="muted"
                  />

                  <button
                    type="button"
                    onClick={p.onResetPrefs}
                    className="inline-flex items-center gap-1.5 pt-1 text-xs text-subtle hover:text-fg"
                  >
                    <RotateCcw className="size-3" /> Reset defaults
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TAB 3: EXPORT */}
        {p.tab === "export" ? (
          <div className="space-y-3.5">
            <label className="block text-xs font-medium text-muted">
              Output filename stem
              <input
                type="text"
                value={p.exportFilenameStem}
                disabled={p.busy}
                onChange={(e) => p.onExportFilenameStem(e.target.value)}
                className="mt-1.5 h-8 w-full rounded-[var(--radius-sm)] border border-border-strong bg-bg px-2.5 text-xs text-fg focus:border-fg focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="block text-[11px] font-medium text-muted">
                Quality
                <select
                  className={SELECT_SM_CLASS}
                  value={p.exportQuality}
                  disabled={p.busy}
                  onChange={(e) => p.onExportQuality(e.target.value as ExportQuality)}
                >
                  <option value="master">Master</option>
                  <option value="high">Balanced</option>
                  <option value="compact">Compact</option>
                </select>
              </label>

              <label className="block text-[11px] font-medium text-muted">
                Codec
                <select
                  className={SELECT_SM_CLASS}
                  value={p.exportCodec}
                  disabled={p.busy}
                  onChange={(e) => p.onExportCodec(e.target.value as ExportCodec)}
                >
                  <option value="auto">Auto</option>
                  <option value="avc" disabled={p.supportedCodecs ? !p.supportedCodecs.avc : false}>
                    H.264{p.supportedCodecs && !p.supportedCodecs.avc ? " ×" : ""}
                  </option>
                  <option value="hevc" disabled={p.supportedCodecs ? !p.supportedCodecs.hevc : false}>
                    H.265{p.supportedCodecs && !p.supportedCodecs.hevc ? " ×" : ""}
                  </option>
                  <option value="av1" disabled={p.supportedCodecs ? !p.supportedCodecs.av1 : false}>
                    AV1{p.supportedCodecs && !p.supportedCodecs.av1 ? " ×" : ""}
                  </option>
                  <option value="vp9" disabled={p.supportedCodecs ? !p.supportedCodecs.vp9 : false}>
                    VP9{p.supportedCodecs && !p.supportedCodecs.vp9 ? " ×" : ""}
                  </option>
                </select>
              </label>

              <label className="block text-[11px] font-medium text-muted">
                Conform FPS
                <select
                  className={SELECT_SM_CLASS}
                  value={p.conformFps ?? 0}
                  disabled={p.busy}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    p.onConformFps(v === 0 ? null : v);
                  }}
                >
                  <option value={0}>Src ({p.meta.fps})</option>
                  <option value={23.976}>23.976</option>
                  <option value={24}>24</option>
                  <option value={25}>25 (PAL)</option>
                  <option value={29.97}>29.97</option>
                  <option value={30}>30</option>
                </select>
              </label>
            </div>

            <div className="space-y-2.5 border-t border-border pt-3">
              <SwitchRow
                label={`Source resolution (${p.meta.width}×${p.meta.height})`}
                checked={p.fullRes}
                disabled={p.busy}
                onChange={p.onFullRes}
              />

              <SwitchRow
                label="TPDF deband / dither"
                detail="Reduces 8-bit sky & shadow banding"
                checked={p.deband}
                disabled={p.busy}
                onChange={p.onDeband}
              />

              <SwitchRow
                label="Export without audio"
                checked={p.muteAudio}
                disabled={p.busy}
                onChange={p.onMuteAudio}
              />

              {p.scrub ? (
                <SwitchRow
                  label={`Trim to In–Out (f${Math.min(p.scrub.from, p.scrub.to)}–${Math.max(p.scrub.from, p.scrub.to)})`}
                  checked={p.trimToSelection}
                  disabled={p.busy}
                  onChange={p.onTrimToSelection}
                  tone="ok"
                />
              ) : null}
            </div>

            <p className="text-[11px] text-subtle tabular-nums">
              Est. ~{est.mbps} Mbps · ~{est.mb} MB ({effectiveOutFrames}f @ {effectiveExportFps} fps)
            </p>

            <Button
              className="w-full"
              variant={p.hasOutput ? "default" : "secondary"}
              disabled={p.busy || !p.hasOutput}
              onClick={p.onExportMp4}
            >
              {p.phase === "exporting" ? <Loader2 className="animate-spin" /> : <Download />}
              Encode MP4
            </Button>

            {/* Client Review Speed Selector */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-xs text-muted">Review slow-mo</span>
              <div className="grid h-7 grid-cols-3 gap-0.5 rounded-[8px] border border-border bg-bg p-0.5 text-[11px]">
                {([1, 0.5, 0.25] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    disabled={p.busy}
                    onClick={() => p.onReviewSpeed(spd)}
                    className={cn(
                      "rounded-[5px] px-2 font-medium transition-colors",
                      p.reviewSpeed === spd
                        ? "ds-seg-active"
                        : "text-muted hover:text-fg",
                    )}
                  >
                    {spd}×
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              {!p.hasOutput ? (
                <p className="text-[11px] text-subtle">
                  Review &amp; image sequence exports unlock after repair
                </p>
              ) : null}
              <div className={cn("grid grid-cols-2 gap-1.5", !p.hasOutput && "opacity-75")}>
              <Button
                variant="secondary"
                size="sm"
                disabled={p.busy || !p.hasOutput}
                onClick={() => p.onExportClientReview("wipe")}
                title="Encode presentation Before/After moving-wipe MP4"
              >
                <Columns2 className="size-3.5" />
                Wipe MP4
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={p.busy || !p.hasOutput}
                onClick={() => p.onExportClientReview("sbs")}
                title="Encode Side-by-Side Before/After MP4"
              >
                <Columns2 className="size-3.5" />
                Side MP4
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={p.busy || !p.hasOutput}
                onClick={() => p.onExportSequence("png")}
              >
                <Images className="size-3.5" />
                PNG ZIP
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={p.busy || !p.hasOutput}
                onClick={() => p.onExportSequence("jpeg")}
              >
                JPEG ZIP
              </Button>
              </div>
            </div>

            {/* NLE Markers & Project I/O */}
            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-[11px] font-medium text-subtle">NLE Markers &amp; Project</p>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => p.onExportNle("resolve-csv")}
                  className="h-7 rounded-[var(--radius-sm)] border border-border bg-bg px-1.5 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  Resolve CSV
                </button>
                <button
                  type="button"
                  onClick={() => p.onExportNle("edl")}
                  className="h-7 rounded-[var(--radius-sm)] border border-border bg-bg px-1.5 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  CMX EDL
                </button>
                <button
                  type="button"
                  onClick={() => p.onExportNle("xml")}
                  className="h-7 rounded-[var(--radius-sm)] border border-border bg-bg px-1.5 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  FCP/Pr XML
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={p.onCopyQaMarkdown}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  <ClipboardCopy className="size-3" /> Copy QA MD
                </button>
                <button
                  type="button"
                  disabled={!p.hasOutput}
                  onClick={p.onDownloadReport}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg disabled:opacity-40"
                >
                  <FileJson className="size-3" /> Report JSON
                </button>
                <button
                  type="button"
                  onClick={p.onSaveProject}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  <Save className="size-3" /> Save Project
                </button>
                <label className="inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg">
                  <FolderOpen className="size-3" /> Load Project
                  <input
                    type="file"
                    accept=".json,.dropstitch.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) p.onLoadProject(f);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={p.onDownloadLog}
                  title="Download full local session debug log (.txt)"
                  className="col-span-2 inline-flex h-7 items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2 text-[11px] font-medium text-muted transition-colors hover:border-border-strong hover:text-fg"
                >
                  <FileJson className="size-3" /> Download Session Log
                </button>
              </div>
            </div>

            {p.download ? (
              <div className="space-y-2 border-t border-border pt-3">
                {!p.download.name.endsWith(".zip") ? (
                  <Button
                    className="w-full"
                    variant="secondary"
                    size="sm"
                    onClick={p.onCompareExported}
                  >
                    <Columns2 className="size-3.5 text-ok" />
                    Open Before / After Wipe
                  </Button>
                ) : null}
                <Button
                  className="w-full"
                  onClick={() => saveBlobFile(p.download!.url, p.download!.name)}
                >
                  <Download />
                  Save {p.download.name.endsWith(".zip") ? "ZIP" : "MP4"}
                </Button>
                <p className="truncate text-[11px] text-subtle">{p.download.name}</p>
              </div>
            ) : null}

            {p.hasOutput ? (
              <div className="rounded-[var(--radius-sm)] border border-border bg-bg p-3">
                <p className="text-xs font-medium text-fg">Saved you a re-render?</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                  Follow{" "}
                  <a
                    href="https://x.com/begtinOji"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                  >
                    @begtinOji
                  </a>{" "}
                  on X for AI VFX tools &amp; custom creative pipelines — open for studio
                  collaborations.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[11.5px]">
                  <a
                    href="https://x.com/begtinOji"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 font-medium text-fg hover:underline"
                  >
                    Follow on X
                    <ArrowUpRight className="size-3" />
                  </a>
                  <a
                    href="https://t.me/begtinoji"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-muted transition-colors hover:text-fg"
                  >
                    Telegram
                    <ArrowUpRight className="size-3" />
                  </a>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Pinned Bottom Action Dock (zero Test 1 clutter, zero duplicate model picker) */}
      <div className="shrink-0 space-y-2.5 border-t border-border bg-[var(--ds-well)] p-4">
        {p.modelLoad ? (
          <div className="rounded-[var(--radius-sm)] border border-border bg-surface px-2.5 py-2 text-[11px] text-muted">
            {p.modelLoad.stage === "download"
              ? `Downloading ${p.modelLoad.kind}${
                  p.modelLoad.loaded
                    ? ` · ${(p.modelLoad.loaded / 1e6).toFixed(1)}${
                        p.modelLoad.total ? ` / ${(p.modelLoad.total / 1e6).toFixed(1)}` : ""
                      } MB`
                    : "…"
                }`
              : `Compiling ${p.modelLoad.kind} on ${p.modelLoad.backend}…`}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium text-fg">
            {p.caps?.webgpu || p.lastBackend?.backend === "webgpu" ? (
              <Zap className="size-3.5 shrink-0 text-ok" />
            ) : (
              <Cpu className="size-3.5 shrink-0 text-subtle" />
            )}
            <span className="truncate">{qualityDisplayName(p.quality)}</span>
          </span>
          <span className="shrink-0 text-[11px] text-subtle tabular-nums">
            {p.etaText ? p.etaText : backendBadgeLabel(p.caps, p.lastBackend, p.quality, p.backendPref)}
          </span>
        </div>

        {/* Non-destructive reassurance banner when an output already exists */}
        {p.hasOutput && p.phase !== "repairing" ? (
          <p
            className={cn(
              "rounded-[var(--radius-sm)] border px-2.5 py-1.5 text-[11px] leading-snug",
              switchingModel || switchingSettings
                ? "border-ok/35 bg-surface text-ok"
                : "border-border bg-surface text-subtle",
            )}
          >
            {switchingModel
              ? `Saves ${qualityDisplayName(p.outputQuality)} as Take A · renders ${qualityDisplayName(p.quality)} fresh from original`
              : switchingSettings
                ? "Settings changed · saves current as Take A · renders fresh from original"
                : "Non-destructive · always renders from original source"}
          </p>
        ) : null}

        {p.phase === "repairing" ? (
          <Button className="w-full" size="lg" variant="secondary" onClick={p.onCancelRepair}>
            <Square className="size-3.5 shrink-0" />
            <span className="truncate">Cancel (keep finished)</span>
          </Button>
        ) : (
          <Button
            className="w-full"
            size="lg"
            disabled={!canRunRepair}
            onClick={() => p.onRepair()}
          >
            <Wand2 className="size-4 shrink-0" />
            <span className="truncate">{repairActionLabel}</span>
          </Button>
        )}

        {/* Context-aware secondary actions: Repair selection only / Retry failed */}
        {p.phase !== "repairing" && (p.scrub || p.failedCount > 0) ? (
          <div className="flex gap-1.5">
            {p.scrub && canRunRepair ? (
              <Button
                className="min-w-0 flex-1"
                variant="secondary"
                size="sm"
                onClick={() => p.onRepair({ onlySelection: true })}
              >
                <span className="truncate">
                  Fix In–Out (f{Math.min(p.scrub.from, p.scrub.to)}–
                  {Math.max(p.scrub.from, p.scrub.to)})
                </span>
              </Button>
            ) : null}
            {p.failedCount > 0 && !p.busy ? (
              <Button
                className="shrink-0"
                variant="secondary"
                size="sm"
                onClick={() => p.onRepair({ onlyFailed: true })}
              >
                <RefreshCw className="size-3" />
                Retry {p.failedCount}
              </Button>
            ) : null}
          </div>
        ) : null}

        {p.hasOutput && p.phase !== "repairing" ? (
          <div className="flex items-center gap-1.5">
            {p.tab !== "export" ? (
              <Button
                className="min-w-0 flex-1"
                variant="secondary"
                size="sm"
                disabled={p.busy}
                onClick={() => p.onTab("export")}
              >
                <Download className="size-3.5 shrink-0" />
                <span className="truncate">Export ({p.repairedCount})</span>
              </Button>
            ) : null}
            <Button
              className={p.tab === "export" ? "w-full" : "shrink-0"}
              variant="ghost"
              size="sm"
              disabled={p.busy}
              onClick={p.onClearRepair}
              title="Reset output back to untouched original video (keeps your marks and saved Takes)"
            >
              <RotateCcw className="size-3.5 shrink-0" />
              <span>Clear repair</span>
            </Button>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
