import { CheckCircle2, Info, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ClipDiagnosis, TaskMode } from "@/lib/dropstitch/types";

const MODE_LABEL: Record<TaskMode, string> = {
  drops: "Skipped frames",
  cadence: "Rhythmic stutter",
  freezes: "Frozen holds",
  both: "Freezes + skips",
};

export function TriageBanner({
  diagnosis,
  currentMode,
  busy,
  onApplyMode,
  onDismiss,
}: {
  diagnosis: ClipDiagnosis;
  currentMode: TaskMode;
  busy: boolean;
  onApplyMode: (mode: TaskMode) => void;
  onDismiss?: () => void;
}) {
  const alreadyOptimal = currentMode === diagnosis.recommendedMode;

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--radius-md)] border border-border bg-surface px-3.5 py-2.5 shadow-[var(--ds-card-shadow)]">
      <div className="flex min-w-0 items-center gap-2.5">
        {alreadyOptimal && !diagnosis.vfr?.isVfr ? (
          <CheckCircle2 className="size-4 shrink-0 text-ok" />
        ) : (
          <Info className="size-4 shrink-0 text-muted" />
        )}
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg">{diagnosis.headline}</p>
          <p className="truncate text-xs text-muted">{diagnosis.detail}</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {!alreadyOptimal ? (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => onApplyMode(diagnosis.recommendedMode)}
          >
            Switch to {MODE_LABEL[diagnosis.recommendedMode]}
          </Button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss triage banner"
            className="rounded p-1 text-subtle hover:bg-surface-2 hover:text-fg"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
