import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getCachedModelKinds,
  MODEL_CATALOG,
  type RifeKind,
} from "@/lib/dropstitch/model-cache";
import type { Quality } from "@/lib/dropstitch/types";

interface ModelOption {
  quality: Quality;
  kind: RifeKind | null;
  label: string;
  sizeLabel: string;
  note: string;
}

const OPTIONS: ModelOption[] = [
  ...MODEL_CATALOG.map((m) => ({
    quality: m.quality as Quality,
    kind: m.kind,
    label: m.label,
    sizeLabel: `${m.sizeMb.toFixed(0)} MB`,
    note: m.note,
  })),
  {
    quality: "dis",
    kind: null,
    label: "DIS Optical Flow",
    sizeLabel: "0 MB",
    note: "Non-neural fallback — zero weight download, works offline immediately",
  },
];

export function ModelSelector({
  value,
  disabled,
  onChange,
  onOpenModels,
}: {
  value: Quality;
  disabled: boolean;
  onChange: (q: Quality) => void;
  onOpenModels?: () => void;
}) {
  const [cached, setCached] = useState<Set<RifeKind>>(new Set());

  useEffect(() => {
    void getCachedModelKinds().then(setCached);
  }, [value]);

  const active = OPTIONS.find((o) => o.quality === value) ?? OPTIONS[0]!;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs text-subtle">
        <span className="font-medium">Model</span>
        {onOpenModels ? (
          <button
            type="button"
            onClick={onOpenModels}
            className="text-subtle underline decoration-border-strong underline-offset-2 transition-colors hover:text-fg hover:decoration-fg"
            title="Manage local ONNX model cache"
          >
            Manage cache ({OPTIONS.length})
          </button>
        ) : (
          <span>{OPTIONS.length} local</span>
        )}
      </div>
      <div className="space-y-1" role="radiogroup" aria-label="Interpolation model">
        {OPTIONS.map((opt) => {
          const selected = opt.quality === value;
          const isCached = opt.kind ? cached.has(opt.kind) : true;
          return (
            <button
              key={opt.quality}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(opt.quality)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-[9px] border px-3 py-2 text-left transition-colors disabled:opacity-45",
                selected
                  ? "border-border-strong bg-bg text-fg"
                  : "border-transparent bg-transparent text-muted hover:bg-bg/60 hover:text-fg",
              )}
            >
              <span className="truncate text-[13px] font-medium text-fg">{opt.label}</span>

              <span className="flex shrink-0 items-center gap-1.5 text-xs text-subtle">
                {isCached && opt.kind ? (
                  <Check className="size-3.5 text-ok" aria-label="Cached locally" />
                ) : null}
                <span className={selected ? "font-medium text-fg" : ""}>{opt.sizeLabel}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs leading-snug text-subtle">{active.note}</p>
    </div>
  );
}
