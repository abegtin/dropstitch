import { useEffect, useRef, useState } from "react";
import {
  Check,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  RotateCcw,
  Trash2,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  clearModelCache,
  deleteCachedModel,
  getCachedModelKinds,
  MODEL_CATALOG,
  prefetchModel,
  type RifeKind,
} from "@/lib/dropstitch/model-cache";
import type { ModelBenchmark } from "@/lib/dropstitch/prefs";
import type { ComputeCapabilities } from "@/lib/dropstitch/rife";
import type { Quality } from "@/lib/dropstitch/types";

export function ModelManagerModal({
  caps,
  benchmarks,
  onResetWorker,
  onClose,
}: {
  caps: ComputeCapabilities | null;
  benchmarks: Partial<Record<Quality, ModelBenchmark>>;
  onResetWorker: () => void;
  onClose: () => void;
}) {
  const [cached, setCached] = useState<Set<RifeKind>>(new Set());
  const [clearing, setClearing] = useState(false);
  const [busyKind, setBusyKind] = useState<RifeKind | null>(null);
  const [dlPct, setDlPct] = useState<number>(0);
  const [err, setErr] = useState<string | null>(null);
  const [online, setOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const refresh = () => {
    void getCachedModelKinds().then(setCached);
  };

  useEffect(() => {
    refresh();
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener("online", onUp);
    window.addEventListener("offline", onDown);
    return () => {
      window.removeEventListener("online", onUp);
      window.removeEventListener("offline", onDown);
    };
  }, []);

  const handleClear = async () => {
    setClearing(true);
    setErr(null);
    await clearModelCache();
    setCached(new Set());
    setClearing(false);
  };

  const handlePrefetch = async (kind: RifeKind) => {
    setBusyKind(kind);
    setDlPct(0);
    setErr(null);
    try {
      await prefetchModel(kind, (loaded, total) => {
        if (total) setDlPct(Math.round((loaded / total) * 100));
      });
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Pre-download failed.");
    } finally {
      setBusyKind(null);
      setDlPct(0);
    }
  };

  const handleDeleteOne = async (kind: RifeKind) => {
    setBusyKind(kind);
    await deleteCachedModel(kind);
    refresh();
    setBusyKind(null);
  };

  const cachedMb = MODEL_CATALOG.filter((m) => cached.has(m.kind)).reduce(
    (s, m) => s + m.sizeMb,
    0,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-[var(--ds-scrim)] p-4 pt-12 backdrop-blur-[4px] sm:p-10"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-manager-title"
        className="flex max-h-[86dvh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border-strong bg-surface shadow-[var(--ds-modal-shadow)] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2
              id="model-manager-title"
              className="text-[16px] font-semibold tracking-[-0.02em] text-fg"
            >
              Local Compute &amp; Models
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              ONNX weights run inside your browser and cache offline after first load.
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="space-y-2 rounded-[var(--radius-md)] border border-border bg-bg p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-fg">
                {caps?.webgpu ? (
                  <>
                    <Zap className="size-3.5 text-ok" /> WebGPU hardware acceleration active
                  </>
                ) : (
                  <>
                    <Cpu className="size-3.5 text-muted" /> Local CPU WASM mode
                  </>
                )}
              </span>
              <span className="text-[11px] text-muted tabular-nums">
                {caps?.wasmThreaded ? `${caps.threads} WASM threads` : "1 thread"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate text-subtle">
                {caps?.adapterInfo ? `GPU: ${caps.adapterInfo}` : "Adapter: software / default"}
              </span>
              <span
                className={
                  online
                    ? "inline-flex shrink-0 items-center gap-1 font-medium text-ok"
                    : "inline-flex shrink-0 items-center gap-1 text-muted"
                }
              >
                {online ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
                {online ? "Online" : `Offline (${cached.size} cached)`}
              </span>
            </div>
          </div>

          {err ? (
            <p className="rounded-[var(--radius-sm)] border border-danger/35 bg-bg px-3 py-2 text-xs text-danger">
              {err}
            </p>
          ) : null}

          <div className="divide-y divide-border overflow-hidden rounded-[var(--radius-md)] border border-border bg-bg/40">
            {MODEL_CATALOG.map((m) => {
              const isCached = cached.has(m.kind);
              const isBusy = busyKind === m.kind;
              const bench = benchmarks[m.quality];
              return (
                <div key={m.kind} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-fg">
                      <span>{m.label}</span>
                      <span className="text-[11px] font-normal text-subtle tabular-nums">
                        {m.sizeMb.toFixed(1)} MB
                      </span>
                      {bench ? (
                        <span className="rounded-[5px] border border-border bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-ok tabular-nums">
                          ~{bench.ms >= 1000 ? `${(bench.ms / 1000).toFixed(1)}s` : `${bench.ms}ms`}
                          /f · {bench.backend}
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">{m.note}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isBusy ? (
                      <span className="inline-flex items-center gap-1 text-xs text-muted tabular-nums">
                        <Loader2 className="size-3.5 animate-spin" />
                        {dlPct > 0 ? `${dlPct}%` : "…"}
                      </span>
                    ) : isCached ? (
                      <>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-ok">
                          <Check className="size-3.5" /> Cached
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteOne(m.kind)}
                          title={`Delete ${m.label} from offline cache`}
                          className="rounded p-1 text-subtle transition-colors hover:bg-surface-2 hover:text-danger"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!online || busyKind !== null}
                        onClick={() => void handlePrefetch(m.kind)}
                      >
                        <Download className="size-3" />
                        Cache
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-[var(--ds-well)] px-5 py-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted tabular-nums">
            <HardDrive className="size-3.5 text-subtle" />
            {cached.size ? `${cachedMb.toFixed(1)} MB cached locally` : "No models cached yet"}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={onResetWorker}
              title="Terminate and restart ONNX worker to immediately reclaim GPU/WASM memory"
            >
              <RotateCcw className="size-3.5" />
              Reset worker
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!cached.size || clearing}
              onClick={() => void handleClear()}
            >
              <Trash2 className="size-3.5" />
              Clear all
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
